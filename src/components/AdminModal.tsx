import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  BarChart3,
  Bell,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Delete,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderTree,
  HelpCircle,
  ImagePlus,
  KeyRound,
  Link2,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Navigation,
  Package,
  Palette,
  Pencil,
  Percent,
  PhoneCall,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Star,
  Store,
  Tag,
  Timer,
  Trash2,
  TrendingUp,
  Truck,
  Video,
  Volume2,
  Wallet,
  X,
} from 'lucide-react';
import {
  FESTIVAL_BANNER_PRESETS,
  formatINR,
  RETURN_POLICY_PRESETS,
} from '../data/products';
import {
  AbandonedCartRecord,
  AdminAlertEvent,
  CategoryConfig,
  CouponCodeDef,
  CustomerWallet,
  DeliveryPartnerKycApplication,
  FeatureFlags,
  HeroBanner,
  isOrderAutoArchiveEligible,
  MasterOperatingLogEntry,
  OrderStatus,
  Product,
  ProductQuestion,
  ProductReview,
  RefundProcessStatus,
  ReplacementRequest,
  ReplacementRequestStatus,
  RiderDispatchProfile,
  RiderDutyStatus,
  ScreenThemePalette,
  SearchAnalyticsEntry,
  SellerKycApplication,
  SellerKycStatus,
  ServiceablePincode,
  SizeChartRow,
  SortOption,
  StoreComplaint,
  StoreOrder,
  StoreSettings,
  VideoAd,
  WalletTransactionType,
} from '../types';
import {
  computeRiderLoadStats,
  getRiderDispatchProfile,
  isDefectClaimReason,
  selectBestEligibleRider,
} from '../utils/riderDispatch';
import {
  analyzeAndPurgeProducts,
  getActiveAppOrigin,
  getActiveRoleUrl,
  getProductEffectiveImage,
  isPankajMegaMartProduct,
  isPendingApprovalProduct,
  isProductMissingImage,
  readUnifiedProductsWithPending,
} from '../utils/storeIsolation';
import { db } from '../firebase';

const AdminSettlementAuditSection = lazy(() =>
  import('./AdminSettlementAuditSection').then((m) => ({
    default: m.AdminSettlementAuditSection,
  }))
);
import { buildPromoAssetsForProduct } from '../utils/aiStoreAutopilotClient';
import {
  AiCleanupRunResult,
  runAiAdminAutopilotCleanup,
} from '../utils/adminAutopilotEngine';
import {
  isValidSixDigitPin,
  subscribeToAdminOrdersAlerts,
} from '../utils/firebaseStoreSync';
import {
  AdminSellerAccount,
  claimFirstRunPinOnServer,
  clearInMemoryAuthToken,
  fetchAdminSellers,
  fetchServerAuthStatus,
  getInMemoryAuthToken,
  ServerAuthStatus,
  updatePinOnServer,
  verifyPinOnServer,
  verifyServerSession,
} from '../utils/serverAuthClient';
import {
  buildAbandonedCartRecoveryMessage,
  buildRecoveryWhatsAppUrl,
  buildWhatsAppPromoMessage,
  buildWhatsAppPromoUrl,
} from '../utils/growthTools';
import {
  buildAdminOrderActionLinks,
  DEFAULT_EMAILJS_PUBLIC_KEY,
  DEFAULT_EMAILJS_SERVICE_ID,
  DEFAULT_EMAILJS_TEMPLATE_ID,
  DEFAULT_OWNER_EMAIL,
  DEFAULT_OWNER_PHONE_10,
  DEFAULT_TELEGRAM_CHAT_ID,
  playAdminLoudOrderAlert,
  sendUniversalOwnerAlerts,
} from '../utils/ownerNotifications';
import {
  formatIndianDisplayPhone,
  normalizeIndianPhone10,
  normalizeIndianPhone91,
} from '../utils/inventory';
import {
  buildHindiAdminSummary,
} from '../utils/storeAiEngine';
import { AdminAlertsFeedTab } from './AdminAlertsFeedTab';
import { AdminAutopilotTab } from './AdminAutopilotTab';
import { AdminBannersVideosTab } from './AdminBannersVideosTab';
import { AdminCustomerControlCard } from './AdminCustomerControlCard';
import { AdminProductEditor } from './AdminProductEditor';
import { AdminSellersTab } from './AdminSellersTab';
import { AdminWalletTab } from './AdminWalletTab';
import { BrandedVoiceCallModal } from './BrandedVoiceCallModal';
import { getOrderTotalRefundAmount } from '../utils/walletManager';
import { DeliveryPinControlCard } from './DeliveryPinControlCard';
import {
  DELIVERY_TIME_PRESETS,
  DeliveryCountdownTimer,
} from './DeliveryCountdownTimer';
import { ImageCropperModal, AspectPresetId } from './ImageCropperModal';
import { LiveOrderMapCard } from './LiveOrderMapCard';
import { MasterAiReportModal } from './MasterAiReportModal';
import { ProductVisual } from './ProductVisual';

const LazyHeaderSellerApp = lazy(() =>
  import('./SellerApp')
    .then((m) => ({ default: m.SellerApp }))
    .catch(async () => {
      await new Promise((r) => setTimeout(r, 350));
      return import('./SellerApp').then((m) => ({ default: m.SellerApp }));
    })
);

function toLocalDateTimeInputValue(iso?: string): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 24 * 3600 * 1000);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

const QUICK_ORDER_STATUSES: OrderStatus[] = [
  'Order Placed',
  'Packed',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
];
const ALL_ORDER_STATUSES: OrderStatus[] = [
  'Order Placed',
  'Packed',
  'Shipped',
  'Out for Delivery',
  'Delivered',
  'Cancelled',
  'Refund Initiated',
  'Replacement Ordered',
];

type AdminTab =
  | 'autopilot'
  | 'alerts'
  | 'orders'
  | 'sellers'
  | 'wallets'
  | 'settlement-audit'
  | 'cart-recovery'
  | 'products'
  | 'complaints'
  | 'reviews'
  | 'categories'
  | 'banners'
  | 'analytics';

interface AdminModalProps {
  isOpen: boolean;
  products: Product[];
  orders: StoreOrder[];
  complaints: StoreComplaint[];
  reviews: ProductReview[];
  questions: ProductQuestion[];
  replacementRequests: ReplacementRequest[];
  heroBanners: HeroBanner[];
  videoAds?: VideoAd[];
  storeSettings: StoreSettings;
  searchAnalytics: SearchAnalyticsEntry[];
  onClose: () => void;
  onUpdateOrderStatus: (orderId: string, status: OrderStatus) => void;
  onUpdateOrderTrackingNote: (orderId: string, note: string) => void;
  onUpdateOrderDeliveryTime: (
    orderId: string,
    targetTimestamp: number,
    durationLabel: string
  ) => void;
  onOpenRiderPreview?: (orderId: string) => void;
  onOpenSellerPortal?: () => void;
  onDeleteOrder: (orderId: string) => void;
  onViewInvoice: (order: StoreOrder) => void;
  onAddProduct: (product: Product) => void;
  onUpdateProduct: (productId: string, updates: Partial<Product>) => void;
  onBulkUpdateProducts: (nextProducts: Product[]) => void;
  onDeleteProduct: (productId: string) => void;
  onUpdateHeroBanners: (banners: HeroBanner[]) => void;
  onUpdateVideoAds?: (ads: VideoAd[]) => void;
  onUpdateStoreSettings: (settings: StoreSettings) => void;
  onClearSearchAnalytics: () => void;
  onUpdateReview: (
    reviewId: string,
    updates: Partial<Pick<ProductReview, 'approved' | 'adminReply'>>
  ) => void;
  onDeleteReview: (reviewId: string) => void;
  onUpdateQuestion: (
    questionId: string,
    updates: Partial<Pick<ProductQuestion, 'answer' | 'visible'>>
  ) => void;
  onDeleteQuestion: (questionId: string) => void;
  onUpdateReplacementRequest: (
    requestId: string,
    status: ReplacementRequestStatus,
    adminNote?: string
  ) => void;
  onUpdateComplaint: (
    complaintId: string,
    updates: Partial<
      Pick<
        StoreComplaint,
        'status' | 'adminNote' | 'aiReply' | 'autoResolvedAt' | 'resolvedAt'
      >
    >
  ) => void;
  onDeleteSpamComplaints: (
    spamItems: { complaint: StoreComplaint; reason: string }[]
  ) => void;
  onArchiveOrders: (orderIds: string[]) => void;
  abandonedCarts?: AbandonedCartRecord[];
  onUpdateAbandonedCart?: (
    recordId: string,
    updates: { status?: 'Pending' | 'Recovered'; lastRemindedAt?: string }
  ) => void;
  onDeleteAbandonedCart?: (recordId: string) => void;
  adminAlerts?: AdminAlertEvent[];
  onMarkAdminAlertsRead?: (alertIds: string[]) => void;
  onDeleteAdminAlert?: (alertId: string) => void;
  onArchiveAdminAlerts?: (alertIds: string[]) => void;
  onBulkArchiveRiderOrders?: (
    orderIds: string[],
    reason?: string
  ) => Promise<number> | number;
  dedicatedAdminMode?: boolean;
  onOpenDeliveryApp?: () => void;
  onSettleCodCash?: (orderIds: string[]) => void;
  onApproveReturnPickup?: (orderId: string) => void;
  onRejectReturnRequest?: (orderId: string, reason: string) => void;
  onCompleteReturnAndRestock?: (
    orderId: string,
    options?: {
      stockRouting?: 'restock' | 'damaged_scrap';
      adminSellerNote?: string;
      reverseShippingFee?: number;
    }
  ) => void;
  onUpdateReturnRefundStatus?: (
    orderId: string,
    refundStatus: RefundProcessStatus
  ) => void;
  onRequestLiveInspection?: (orderId: string, note?: string) => void;
  sellerKycApplications?: SellerKycApplication[];
  onUpdateLocalSellerKycStatus?: (
    sellerId: string,
    status: SellerKycStatus,
    extra?: { rejectionReason?: string; commissionPercent?: number }
  ) => void;
  deliveryKycApplications?: DeliveryPartnerKycApplication[];
  onUpdateLocalDeliveryKycStatus?: (
    riderId: string,
    status: SellerKycStatus,
    extra?: { rejectionReason?: string }
  ) => void;
  masterLogs?: MasterOperatingLogEntry[];
  isRunningMasterCycle?: boolean;
  onRunMasterCycleNow?: () => void;
  onAssignOrderRider?: (
    orderId: string,
    riderId: string,
    riderName: string,
    note?: string
  ) => void;
  onAssignReturnPickupRider?: (
    orderId: string,
    riderId: string,
    riderName: string,
    note?: string
  ) => void;
  onResolveSecurityFlag?: (flagId: string) => void;
  onAppendMasterLogs?: (logs: MasterOperatingLogEntry[]) => void;
  customerWallets?: Record<string, CustomerWallet>;
  onAdjustCustomerWallet?: (payload: {
    mobile: string;
    customerName?: string;
    type: WalletTransactionType;
    amount: number;
    label: string;
    reasonNote: string;
  }) => { ok: boolean; message: string };
}

export const AdminModal: React.FC<AdminModalProps> = ({
  isOpen,
  products,
  orders,
  complaints,
  reviews,
  questions,
  replacementRequests,
  heroBanners,
  videoAds = [],
  storeSettings,
  searchAnalytics,
  onClose,
  onUpdateOrderStatus,
  onUpdateOrderTrackingNote,
  onUpdateOrderDeliveryTime,
  onOpenRiderPreview,
  onOpenSellerPortal,
  onDeleteOrder,
  onViewInvoice,
  onAddProduct,
  onUpdateProduct,
  onBulkUpdateProducts,
  onDeleteProduct,
  onUpdateHeroBanners,
  onUpdateVideoAds,
  onUpdateStoreSettings,
  onClearSearchAnalytics,
  onUpdateReview,
  onDeleteReview,
  onUpdateQuestion,
  onDeleteQuestion,
  onUpdateReplacementRequest,
  onUpdateComplaint,
  onDeleteSpamComplaints,
  onArchiveOrders,
  abandonedCarts = [],
  onUpdateAbandonedCart,
  onDeleteAbandonedCart,
  adminAlerts = [],
  onMarkAdminAlertsRead,
  onDeleteAdminAlert,
  onArchiveAdminAlerts,
  onBulkArchiveRiderOrders,
  dedicatedAdminMode = false,
  onOpenDeliveryApp,
  onSettleCodCash,
  onApproveReturnPickup,
  onRejectReturnRequest,
  onCompleteReturnAndRestock,
  onUpdateReturnRefundStatus,
  onRequestLiveInspection,
  sellerKycApplications = [],
  onUpdateLocalSellerKycStatus,
  deliveryKycApplications = [],
  onUpdateLocalDeliveryKycStatus,
  masterLogs = [],
  isRunningMasterCycle = false,
  onRunMasterCycleNow,
  onAssignOrderRider,
  onAssignReturnPickupRider,
  onResolveSecurityFlag,
  onAppendMasterLogs,
  customerWallets = {},
  onAdjustCustomerWallet,
}) => {
  const [masterReportModalOpen, setMasterReportModalOpen] = useState<
    'closed' | 'report' | 'inbox'
  >('closed');
  const [isUnlocked, setIsUnlocked] = useState<boolean>(() =>
    Boolean(getInMemoryAuthToken('admin'))
  );
  const [authStatus, setAuthStatus] = useState<ServerAuthStatus | null>(null);
  const [authChecking, setAuthChecking] = useState(false);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [setupPin, setSetupPin] = useState('');
  const [setupPinConfirm, setSetupPinConfirm] = useState('');
  const pinInputRef = useRef<string>('');
  const pinSubmitTimerRef = useRef<number | null>(null);

  const [liveFirestorePendingIds, setLiveFirestorePendingIds] = useState<string[]>([]);
  const [syncedSellerPendingCount, setSyncedSellerPendingCount] = useState<number | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    setAuthChecking(true);
    void (async () => {
      try {
        const status = await fetchServerAuthStatus();
        if (!active) return;
        setAuthStatus(status);
        const token = getInMemoryAuthToken('admin');
        if (token) {
          const ok = await verifyServerSession('admin');
          if (active) setIsUnlocked(ok);
        }
      } finally {
        if (active) setAuthChecking(false);
      }
    })();
    void (async () => {
      try {
        const snap = await getDocs(query(collection(db, 'products'), limit(250)));
        if (!active) return;
        const pendingIds: string[] = [];
        snap.forEach((docSnap) => {
          const raw = (docSnap.data() || {}) as Record<string, unknown>;
          const st = String(
            raw.sellerApprovalStatus ?? raw.approvalStatus ?? raw.status ?? ''
          )
            .trim()
            .toLowerCase();
          if (st === 'pending') {
            pendingIds.push(String(raw.id || docSnap.id).trim());
          }
        });
        setLiveFirestorePendingIds(pendingIds.filter(Boolean));
      } catch {
        // Ignore offline/permission errors for badge count scan
      }
    })();
    return () => {
      active = false;
    };
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (pinSubmitTimerRef.current !== null) {
        window.clearTimeout(pinSubmitTimerRef.current);
      }
    };
  }, []);

  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [returnRoutingByOrder, setReturnRoutingByOrder] = useState<
    Record<string, 'restock' | 'damaged_scrap'>
  >({});
  const [returnSellerNoteByOrder, setReturnSellerNoteByOrder] = useState<
    Record<string, string>
  >({});

  // Security PIN Manager state (Admin Settings — verified & updated on server only)
  const [newAdminPin, setNewAdminPin] = useState('');
  const [confirmAdminPin, setConfirmAdminPin] = useState('');
  const [adminPinError, setAdminPinError] = useState('');
  const [savingAdminPin, setSavingAdminPin] = useState(false);

  const [pinSuccessToast, setPinSuccessToast] = useState<string | null>(null);
  const pinToastTimerRef = useRef<number | null>(null);

  const showPinSuccessToast = (msg: string) => {
    setPinSuccessToast(msg);
    if (pinToastTimerRef.current !== null) {
      window.clearTimeout(pinToastTimerRef.current);
    }
    pinToastTimerRef.current = window.setTimeout(() => {
      setPinSuccessToast(null);
      pinToastTimerRef.current = null;
    }, 3500);
  };

  useEffect(() => {
    return () => {
      if (pinToastTimerRef.current !== null) {
        window.clearTimeout(pinToastTimerRef.current);
      }
    };
  }, []);

  const handleSaveNewAdminPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminPinError('');
    const nextPin = newAdminPin.replace(/\D/g, '').trim();
    const confirmPin = confirmAdminPin.replace(/\D/g, '').trim();
    if (!isValidSixDigitPin(nextPin)) {
      setAdminPinError('Admin PIN ठीक 6 अंकों (0-9) का होना चाहिए।');
      return;
    }
    if (nextPin !== confirmPin) {
      setAdminPinError('नया Admin PIN और Confirm PIN एक जैसा नहीं है।');
      return;
    }
    setSavingAdminPin(true);
    try {
      const result = await updatePinOnServer('admin', nextPin);
      if (!result.ok) {
        setAdminPinError(result.error || 'Could not update Admin PIN.');
        return;
      }
      setNewAdminPin('');
      setConfirmAdminPin('');
      showPinSuccessToast('✅ नया Admin PIN सर्वर पर सुरक्षित सेव हो गया है!');
    } finally {
      setSavingAdminPin(false);
    }
  };

  const [promoProduct, setPromoProduct] = useState<Product | null>(null);
  const [promoDraftText, setPromoDraftText] = useState('');
  const [copiedPromoModal, setCopiedPromoModal] = useState(false);
  const [activeCallOrder, setActiveCallOrder] = useState<StoreOrder | null>(
    null
  );
  const [copiedAdminShortcut, setCopiedAdminShortcut] = useState(false);
  const [copiedDeliveryShortcut, setCopiedDeliveryShortcut] = useState(false);
  const [copiedSellerShortcut, setCopiedSellerShortcut] = useState(false);
  const [shortcutSellers, setShortcutSellers] = useState<AdminSellerAccount[]>(
    []
  );
  const [selectedShortcutSellerId, setSelectedShortcutSellerId] = useState('');
  const [headerInspectedSeller, setHeaderInspectedSeller] =
    useState<AdminSellerAccount | null>(null);

  useEffect(() => {
    if (!isOpen || !isUnlocked) return;
    let active = true;
    void fetchAdminSellers()
      .then((res) => {
        if (!active || !res.ok || !Array.isArray(res.sellers)) return;
        setShortcutSellers(res.sellers);
        setSelectedShortcutSellerId((prev) =>
          prev && res.sellers.some((s) => s.id === prev)
            ? prev
            : res.sellers[0]?.id || ''
        );
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isOpen, isUnlocked]);

  const appendHeaderSellerAudit = (
    seller: Pick<AdminSellerAccount, 'id' | 'shopName'>,
    action: string,
    details?: string
  ) => {
    const entry = {
      id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sellerId: seller.id,
      shopName: seller.shopName || 'Pankaj Mega Mart',
      action,
      details,
      at: new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }),
    };
    const nextLogs = [
      entry,
      ...(Array.isArray(storeSettings.adminSellerAuditLogs)
        ? storeSettings.adminSellerAuditLogs
        : []),
    ].slice(0, 120);
    onUpdateStoreSettings({
      ...storeSettings,
      adminSellerAuditLogs: nextLogs,
    });
  };

  const getRoleShortcutUrl = (
    mode: 'admin' | 'delivery' | 'seller'
  ): string => getActiveRoleUrl(mode);

  const handleCopyRoleShortcut = (mode: 'admin' | 'delivery' | 'seller') => {
    const url = getRoleShortcutUrl(mode);
    const fallbackCopy = () => {
      try {
        const el = document.createElement('textarea');
        el.value = url;
        el.setAttribute('readonly', '');
        el.style.position = 'fixed';
        el.style.opacity = '0';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        document.body.removeChild(el);
      } catch {
        // Ignore clipboard restrictions
      }
    };
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).catch(fallbackCopy);
    } else {
      fallbackCopy();
    }
    if (mode === 'admin') {
      setCopiedAdminShortcut(true);
      window.setTimeout(() => setCopiedAdminShortcut(false), 2600);
    } else if (mode === 'delivery') {
      setCopiedDeliveryShortcut(true);
      window.setTimeout(() => setCopiedDeliveryShortcut(false), 2600);
    } else {
      setCopiedSellerShortcut(true);
      window.setTimeout(() => setCopiedSellerShortcut(false), 2600);
    }
  };

  const handleOpenSelectedSellerInspect = () => {
    const target =
      shortcutSellers.find((s) => s.id === selectedShortcutSellerId) ||
      shortcutSellers[0];
    if (!target) {
      setActiveTab('sellers');
      return;
    }
    appendHeaderSellerAudit(
      target,
      'दुकान खोली (Admin Inspect)',
      `Owner: ${target.ownerName || '—'}`
    );
    setHeaderInspectedSeller(target);
  };

  const openPromoForProduct = (product: Product) => {
    setPromoProduct(product);
    setPromoDraftText(buildWhatsAppPromoMessage(product, storeSettings));
    setCopiedPromoModal(false);
  };

  const pendingAbandonedCount = useMemo(
    () => abandonedCarts.filter((c) => c.status !== 'Recovered').length,
    [abandonedCarts]
  );

  const [activeTab, setActiveTabState] = useState<AdminTab>(() => {
    try {
      const saved = window.sessionStorage.getItem('pmm_admin_tab') as AdminTab | null;
      const validTabs: AdminTab[] = [
        'autopilot',
        'alerts',
        'orders',
        'sellers',
        'cart-recovery',
        'products',
        'complaints',
        'reviews',
        'categories',
        'banners',
        'analytics',
      ];
      return saved && validTabs.includes(saved) ? saved : 'autopilot';
    } catch {
      return 'autopilot';
    }
  });
  const [aiStoreUpdateTriggerKey, setAiStoreUpdateTriggerKey] = useState(0);
  const [focusMagicAddKey, setFocusMagicAddKey] = useState(0);

  // Live Admin-Only Loud Bell + Hindi Voice Alerts (ONLY active after Admin PIN unlock)
  const [alertCount, setAlertCount] = useState(0);
  const [alertBanner, setAlertBanner] = useState<{
    kind:
      | 'new_order'
      | 'order_cancelled'
      | 'order_delivered'
      | 'new_complaint'
      | 'refund'
      | 'replacement'
      | 'ai_rejected';
    title: string;
    detail: string;
    targetTab: AdminTab;
  } | null>(null);
  const [alertTestStatus, setAlertTestStatus] = useState<string | null>(null);
  const [isTestingAlerts, setIsTestingAlerts] = useState(false);
  const [complaintNoteDrafts, setComplaintNoteDrafts] = useState<
    Record<string, string>
  >({});
  const alertedEventsRef = useRef<Set<string>>(new Set());
  const complaintsSeededRef = useRef(false);
  const knownComplaintIdsRef = useRef<Set<string>>(new Set());
  const alertsSeededRef = useRef(false);
  const knownAlertIdsRef = useRef<Set<string>>(new Set());
  const sellerKycSeededRef = useRef(false);
  const knownSellerKycIdsRef = useRef<Set<string>>(new Set());
  const deliveryKycSeededRef = useRef(false);
  const knownDeliveryKycIdsRef = useRef<Set<string>>(new Set());

  const pendingDeliveryKycCount = useMemo(
    () =>
      deliveryKycApplications.filter(
        (k) => k.status === 'pending_kyc' || k.status === 'pending_review'
      ).length,
    [deliveryKycApplications]
  );

  const unreadAdminAlertsCount = useMemo(
    () => adminAlerts.filter((a) => !a.read).length,
    [adminAlerts]
  );

  const deliveryBoysList = useMemo(() => {
    const syncList = storeSettings.deliveryRidersSync || [];
    const fallbackList = authStatus?.riders || [];
    const combined = syncList.length > 0 ? syncList : fallbackList;
    return combined;
  }, [storeSettings.deliveryRidersSync, authStatus?.riders]);

  const [orderRiderDraftByOrder, setOrderRiderDraftByOrder] = useState<
    Record<string, string>
  >({});
  const [returnRiderDraftByOrder, setReturnRiderDraftByOrder] = useState<
    Record<string, string>
  >({});
  const [dispatchManagerOpen, setDispatchManagerOpen] = useState(false);
  const [dispatchFeedbackByOrder, setDispatchFeedbackByOrder] = useState<
    Record<string, string>
  >({});

  const handleUpdateRiderDispatchProfile = (
    riderId: string,
    riderActive: boolean,
    patch: Partial<RiderDispatchProfile>
  ) => {
    const current = getRiderDispatchProfile(
      riderId,
      storeSettings.riderDispatchProfiles,
      riderActive
    );
    const nextProfile: RiderDispatchProfile = {
      ...current,
      ...patch,
    };
    onUpdateStoreSettings({
      ...storeSettings,
      riderDispatchProfiles: {
        ...(storeSettings.riderDispatchProfiles || {}),
        [riderId]: nextProfile,
      },
    });
  };

  const triggerAdminOrderBanner = (
    kind: 'new_order' | 'order_cancelled' | 'order_delivered',
    order: StoreOrder
  ) => {
    const dedupeKey = `${kind}:${order.orderId}`;
    if (alertedEventsRef.current.has(dedupeKey)) return;
    alertedEventsRef.current.add(dedupeKey);

    playAdminLoudOrderAlert(kind);
    setAlertCount((c) => c + 1);
    setAlertBanner(
      kind === 'order_cancelled'
        ? {
            kind,
            title: `❌ ऑर्डर कैंसिल हुआ — ${order.orderId}`,
            detail: `${order.customerName} (+91 ${order.customerMobile}) · ${formatINR(order.grandTotal)} · कारण: ${order.cancellationReason || 'Customer cancelled'}`,
            targetTab: 'alerts',
          }
        : kind === 'order_delivered'
          ? {
              kind,
              title: `✅ ऑर्डर डिलीवर हो गया — ${order.orderId}`,
              detail: `${order.customerName} (+91 ${order.customerMobile}) · ${formatINR(order.grandTotal)} (${order.paymentMethod === 'COD' ? 'COD Cash Collected' : 'Prepaid'})`,
              targetTab: 'orders',
            }
          : {
              kind,
              title: `🚨 नया ऑर्डर आया है — ${order.orderId}`,
              detail: `${order.customerName} (+91 ${order.customerMobile}) · ${formatINR(order.grandTotal)} (${order.paymentMethod})`,
              targetTab: 'alerts',
            }
    );
  };

  // Dedicated Firestore onSnapshot listener for orders — activates ONLY when Admin PIN is unlocked
  useEffect(() => {
    if (!isOpen || !isUnlocked) return;
    const unsubscribe = subscribeToAdminOrdersAlerts({
      onNewOrder: (order) => triggerAdminOrderBanner('new_order', order),
      onOrderCancelled: (order) =>
        triggerAdminOrderBanner('order_cancelled', order),
      onOrderDelivered: (order) =>
        triggerAdminOrderBanner('order_delivered', order),
    });
    return () => {
      unsubscribe();
    };
  }, [isOpen, isUnlocked]);

  // Universal Admin Alerts live watcher (catches Refund, Replacement, Cancel & New Orders in real time)
  useEffect(() => {
    const ids = new Set(adminAlerts.map((a) => a.id));
    if (!alertsSeededRef.current) {
      knownAlertIdsRef.current = ids;
      alertsSeededRef.current = true;
      return;
    }
    const fresh = adminAlerts.filter((a) => !knownAlertIdsRef.current.has(a.id));
    knownAlertIdsRef.current = ids;

    if (!isOpen || !isUnlocked || fresh.length === 0) return;
    const latest = fresh[0];
    const isRejectedDecision =
      latest.aiDecision === 'Rejected' || latest.aiApproved === false;
    const soundKind = isRejectedDecision
      ? 'ai_rejected'
      : latest.eventType === 'cancelled'
        ? 'order_cancelled'
        : latest.eventType === 'refund'
          ? 'refund'
          : latest.eventType === 'replacement'
            ? 'replacement'
            : 'new_order';
    const dedupeKey = `${soundKind}:${latest.ticketOrOrderId}`;
    if (!alertedEventsRef.current.has(dedupeKey)) {
      alertedEventsRef.current.add(dedupeKey);
      playAdminLoudOrderAlert(soundKind);
      setAlertCount((c) => c + fresh.length);
      setAlertBanner({
        kind: soundKind,
        title: latest.aiDecision
          ? `${isRejectedDecision ? '❌' : '✅'} स्मार्ट फैसला (${latest.aiDecision}) — ${latest.ticketOrOrderId}`
          : latest.eventType === 'refund'
            ? `💸 नया रिटर्न / रिफंड अनुरोध — ${latest.ticketOrOrderId}`
            : latest.eventType === 'replacement'
              ? `🔄 नया रिप्लेसमेंट बुक हुआ — ${latest.ticketOrOrderId}`
              : latest.eventType === 'cancelled'
                ? `❌ ऑर्डर कैंसिल हुआ — ${latest.ticketOrOrderId}`
                : `🚨 नया ऑर्डर आया है — ${latest.ticketOrOrderId}`,
        detail: `${latest.customerName} (+91 ${latest.customerPhone}) · ${formatINR(latest.amount)}${
          latest.aiDecisionReason ? ` · ${latest.aiDecisionReason}` : ''
        }`,
        targetTab: 'alerts',
      });
    }
  }, [adminAlerts, isOpen, isUnlocked]);

  // Admin-only complaint alert watcher (strictly when unlocked)
  useEffect(() => {
    const complaintIds = new Set(complaints.map((c) => c.complaintId));
    if (!complaintsSeededRef.current) {
      knownComplaintIdsRef.current = complaintIds;
      complaintsSeededRef.current = true;
      return;
    }
    const newComplaints = complaints.filter(
      (c) => !knownComplaintIdsRef.current.has(c.complaintId)
    );
    knownComplaintIdsRef.current = complaintIds;

    if (!isOpen || !isUnlocked || newComplaints.length === 0) return;
    const latest = newComplaints[0];
    playAdminLoudOrderAlert('new_complaint');
    setAlertCount((c) => c + newComplaints.length);
    setAlertBanner({
      kind: 'new_complaint',
      title: `🚨 नई शिकायत दर्ज हुई — ${latest.complaintId}`,
      detail: `${latest.customerName} (+91 ${latest.customerMobile}): ${latest.issue}`,
      targetTab: 'complaints',
    });
  }, [complaints, isOpen, isUnlocked]);

  // Admin-only Seller KYC alert watcher (strictly when unlocked)
  useEffect(() => {
    const ids = new Set(sellerKycApplications.map((a) => a.id));
    if (!sellerKycSeededRef.current) {
      knownSellerKycIdsRef.current = ids;
      sellerKycSeededRef.current = true;
      return;
    }
    const fresh = sellerKycApplications.filter(
      (a) => !knownSellerKycIdsRef.current.has(a.id)
    );
    knownSellerKycIdsRef.current = ids;

    if (!isOpen || !isUnlocked || fresh.length === 0) return;
    const latest = fresh[0];
    playAdminLoudOrderAlert('new_order');
    setAlertCount((c) => c + fresh.length);
    setAlertBanner({
      kind: 'new_order',
      title: latest.aiVerified
        ? `🤖✅ नया दुकानदार स्मार्ट जांच से चालू हुआ — ${latest.shopName}`
        : `🏪 नया दुकानदार KYC रिव्यू बाकी — ${latest.shopName}`,
      detail: `${latest.ownerName} (+91 ${latest.mobile}) · स्मार्ट स्कोर: ${latest.aiConfidenceScore ?? 0}%`,
      targetTab: 'sellers',
    });
  }, [sellerKycApplications, isOpen, isUnlocked]);

  // Admin-only Delivery Partner KYC alert watcher (strictly when unlocked)
  useEffect(() => {
    const ids = new Set(deliveryKycApplications.map((a) => a.id));
    if (!deliveryKycSeededRef.current) {
      knownDeliveryKycIdsRef.current = ids;
      deliveryKycSeededRef.current = true;
      return;
    }
    const fresh = deliveryKycApplications.filter(
      (a) => !knownDeliveryKycIdsRef.current.has(a.id)
    );
    knownDeliveryKycIdsRef.current = ids;

    if (!isOpen || !isUnlocked || fresh.length === 0) return;
    const latest = fresh[0];
    playAdminLoudOrderAlert('new_order');
    setAlertCount((c) => c + fresh.length);
    setAlertBanner({
      kind: 'new_order',
      title: latest.aiVerified
        ? `🤖✅ नया डिलीवरी पार्टनर स्मार्ट जांच से चालू — ${latest.fullName}`
        : `🛵 नया डिलीवरी पार्टनर KYC रिव्यू बाकी — ${latest.fullName}`,
      detail: `${latest.vehicleType} (+91 ${latest.mobile}) · स्मार्ट स्कोर: ${latest.aiConfidenceScore ?? 0}%`,
      targetTab: 'analytics',
    });
  }, [deliveryKycApplications, isOpen, isUnlocked]);

  const setActiveTab = (tab: AdminTab) => {
    setActiveTabState(tab);
    try {
      window.sessionStorage.setItem('pmm_admin_tab', tab);
    } catch {
      // Ignore storage errors
    }
  };

  // Orders filter & archived (>7 days) accordion toggle
  const [statusFilter, setStatusFilter] = useState<
    'All' | OrderStatus | 'Return / Pickup'
  >('All');
  const [showArchivedOrders, setShowArchivedOrders] = useState(false);
  const [rejectingReturnOrderId, setRejectingReturnOrderId] = useState<
    string | null
  >(null);
  const [returnRejectReasonDraft, setReturnRejectReasonDraft] = useState('');
  const [zoomedReturnPhotoUrl, setZoomedReturnPhotoUrl] = useState<
    string | null
  >(null);

  // Draft replies, answers & live delivery location notes
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({});
  const [repNoteDrafts, setRepNoteDrafts] = useState<Record<string, string>>({});
  const [trackingNoteDrafts, setTrackingNoteDrafts] = useState<
    Record<string, string>
  >({});
  const [customDeliveryDrafts, setCustomDeliveryDrafts] = useState<
    Record<string, { value: string; unit: 'hours' | 'days' }>
  >({});
  const [copiedRiderOrderId, setCopiedRiderOrderId] = useState<string | null>(
    null
  );
  const [expandedAdminMaps, setExpandedAdminMaps] = useState<
    Record<string, boolean>
  >({});
  const [newCancelReason, setNewCancelReason] = useState('');

  // Product Editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  // Bulk Price Update state (Feature 15)
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [bulkScope, setBulkScope] = useState<'all' | 'selected' | 'category'>('all');
  const [bulkCategory, setBulkCategory] = useState('Fashion');
  const [bulkDirection, setBulkDirection] = useState<'increase' | 'decrease'>('decrease');
  const [bulkMode, setBulkMode] = useState<'percent' | 'flat'>('percent');
  const [bulkAmount, setBulkAmount] = useState('10');
  const [bulkNotice, setBulkNotice] = useState('');
  const [productListFilter, setProductListFilter] = useState<
    'all' | 'broken-image' | 'out-of-stock' | 'other-store'
  >('all');
  const [brokenProductImageIds, setBrokenProductImageIds] = useState<
    Record<string, boolean>
  >({});
  const [showPurgeConfirm, setShowPurgeConfirm] = useState(false);
  const [purgeNotice, setPurgeNotice] = useState('');

  const purgeAnalysis = useMemo(
    () => analyzeAndPurgeProducts(products, brokenProductImageIds),
    [products, brokenProductImageIds]
  );

  const productFilterStats = useMemo(() => {
    let brokenOrMissing = 0;
    let outOfStock = 0;
    let otherStore = 0;
    for (const p of products) {
      if (isProductMissingImage(p) || brokenProductImageIds[p.id]) {
        brokenOrMissing += 1;
      }
      if (!p.inStock) {
        outOfStock += 1;
      }
      if (!isPankajMegaMartProduct(p)) {
        otherStore += 1;
      }
    }
    return { brokenOrMissing, outOfStock, otherStore };
  }, [products, brokenProductImageIds]);

  const filteredAdminProducts = useMemo(() => {
    switch (productListFilter) {
      case 'broken-image':
        return products.filter(
          (p) => isProductMissingImage(p) || brokenProductImageIds[p.id]
        );
      case 'out-of-stock':
        return products.filter((p) => !p.inStock);
      case 'other-store':
        return products.filter((p) => !isPankajMegaMartProduct(p));
      default:
        return products;
    }
  }, [products, productListFilter, brokenProductImageIds]);

  // Category & Sub-Category Manager state (Feature 10)
  const [newCategoryName, setNewCategoryName] = useState('');
  const [subInputs, setSubInputs] = useState<Record<string, string>>({});

  // Coupon Maker state (Feature 12)
  const [cpnCode, setCpnCode] = useState('');
  const [cpnType, setCpnType] = useState<'flat' | 'percent'>('flat');
  const [cpnValue, setCpnValue] = useState('50');
  const [cpnMinOrder, setCpnMinOrder] = useState('499');
  const [cpnMaxCap, setCpnMaxCap] = useState('300');

  // Settings draft (Features 13, 16 + Master Feature Flags)
  const [settingsDraft, setSettingsDraft] = useState<StoreSettings>(() => ({
    ...storeSettings,
    emailjsServiceId:
      storeSettings.emailjsServiceId?.trim() || DEFAULT_EMAILJS_SERVICE_ID,
    emailjsTemplateId:
      storeSettings.emailjsTemplateId?.trim() || DEFAULT_EMAILJS_TEMPLATE_ID,
    emailjsPublicKey:
      storeSettings.emailjsPublicKey?.trim() || DEFAULT_EMAILJS_PUBLIC_KEY,
  }));
  const [settingsSaved, setSettingsSaved] = useState(false);

  // Built-in Cropper for Shop Logo upload (<150KB)
  const [cropTask, setCropTask] = useState<{
    file: File;
    target: 'logo';
    aspect: AspectPresetId;
  } | null>(null);

  const wasOpenRef = React.useRef(false);
  const bulkNoticeTimerRef = React.useRef<number | null>(null);
  const settingsSavedTimerRef = React.useRef<number | null>(null);
  const copiedRiderTimerRef = React.useRef<number | null>(null);

  // Clean up any pending UI feedback timers on unmount
  useEffect(() => {
    return () => {
      if (bulkNoticeTimerRef.current)
        window.clearTimeout(bulkNoticeTimerRef.current);
      if (settingsSavedTimerRef.current)
        window.clearTimeout(settingsSavedTimerRef.current);
      if (copiedRiderTimerRef.current)
        window.clearTimeout(copiedRiderTimerRef.current);
    };
  }, []);

  // Keep Admin settings draft synced with latest cloud settings whenever modal opens
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setSettingsDraft({
        ...storeSettings,
        emailjsServiceId:
          storeSettings.emailjsServiceId?.trim() || DEFAULT_EMAILJS_SERVICE_ID,
        emailjsTemplateId:
          storeSettings.emailjsTemplateId?.trim() ||
          DEFAULT_EMAILJS_TEMPLATE_ID,
        emailjsPublicKey:
          storeSettings.emailjsPublicKey?.trim() || DEFAULT_EMAILJS_PUBLIC_KEY,
      });
    } else if (isOpen) {
      setSettingsDraft((prev) => ({
        ...prev,
        emailjsServiceId:
          storeSettings.emailjsServiceId?.trim() || DEFAULT_EMAILJS_SERVICE_ID,
        emailjsTemplateId:
          storeSettings.emailjsTemplateId?.trim() ||
          DEFAULT_EMAILJS_TEMPLATE_ID,
        emailjsPublicKey:
          storeSettings.emailjsPublicKey?.trim() || DEFAULT_EMAILJS_PUBLIC_KEY,
        telegramBotToken: '',
        telegramChatId: storeSettings.telegramChatId,
        ownerEmail: storeSettings.ownerEmail,
      }));
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, storeSettings]);

  // Low Stock Alerts Calculation (Feature 13)
  const lowStockAlerts = useMemo(() => {
    const threshold = Math.max(1, storeSettings.lowStockThreshold || 2);
    const items: {
      productId: string;
      productTitle: string;
      colorIndex: number;
      colorName: string;
      size: string;
      qty: number;
    }[] = [];

    products.forEach((p) => {
      (p.colors || []).forEach((c, cIdx) => {
        if (!c.sizeStock) return;
        Object.entries(c.sizeStock).forEach(([sz, qty]) => {
          if (typeof qty === 'number' && qty <= threshold) {
            items.push({
              productId: p.id,
              productTitle: p.title,
              colorIndex: cIdx,
              colorName: c.name,
              size: sz,
              qty,
            });
          }
        });
      });
    });
    return items.sort((a, b) => a.qty - b.qty);
  }, [products, storeSettings.lowStockThreshold]);

  // Feature 48: Admin Sales & Earnings Dashboard (Today / Weekly / Monthly)
  const salesStats = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    ).getTime();
    const weekAgo = now.getTime() - 7 * 24 * 60 * 60 * 1000;
    const monthAgo = now.getTime() - 30 * 24 * 60 * 60 * 1000;

    const calc = (sinceTs: number) => {
      let revenue = 0;
      let validOrders = 0;
      let cancelled = 0;
      orders.forEach((o) => {
        const ts = o.createdTimestamp || 0;
        if (ts < sinceTs) return;
        if (o.status === 'Cancelled') {
          cancelled += 1;
        } else {
          validOrders += 1;
          revenue += Number(o.grandTotal) || 0;
        }
      });
      return { revenue, validOrders, cancelled };
    };

    const allValid = orders.filter((o) => o.status !== 'Cancelled');
    const codRevenue = allValid
      .filter((o) => o.paymentMethod === 'COD')
      .reduce((s, o) => s + (o.grandTotal || 0), 0);
    const upiRevenue = allValid
      .filter((o) => o.paymentMethod === 'UPI')
      .reduce((s, o) => s + (o.grandTotal || 0), 0);

    return {
      today: calc(startOfToday),
      weekly: calc(weekAgo),
      monthly: calc(monthAgo),
      totalCancelled: orders.filter((o) => o.status === 'Cancelled').length,
      codRevenue,
      upiRevenue,
    };
  }, [orders]);

  const customerAndCityAnalytics = useMemo(() => {
    const nowTs = Date.now();
    const sevenDaysAgo = nowTs - 7 * 24 * 60 * 60 * 1000;
    const customerFirstOrder = new Map<string, number>();
    const productCategoryById = new Map<string, string>();
    for (const p of products) {
      const cat = p.primaryCategory || p.categories?.[0];
      if (p.id && cat) {
        productCategoryById.set(p.id, cat);
      }
    }

    const cityMap = new Map<
      string,
      {
        city: string;
        ordersCount: number;
        deliveredCount: number;
        revenue: number;
        codRevenue: number;
        onlineRevenue: number;
        categoryCounts: Record<string, number>;
      }
    >();

    for (const o of orders) {
      const mobileKey =
        (o.customerMobile || '').replace(/\D/g, '').slice(-10) ||
        (o.customerName || '').trim().toLowerCase();
      if (mobileKey) {
        const ts = o.createdTimestamp || nowTs;
        const prevFirst = customerFirstOrder.get(mobileKey);
        if (prevFirst === undefined || ts < prevFirst) {
          customerFirstOrder.set(mobileKey, ts);
        }
      }

      if (o.status === 'Cancelled') continue;

      const rawCity = (o.cityState || '').split(',')[0].trim();
      const cityLabel = rawCity || 'Kasganj';
      const cityKey = cityLabel.toLowerCase();
      let entry = cityMap.get(cityKey);
      if (!entry) {
        entry = {
          city: cityLabel,
          ordersCount: 0,
          deliveredCount: 0,
          revenue: 0,
          codRevenue: 0,
          onlineRevenue: 0,
          categoryCounts: {},
        };
        cityMap.set(cityKey, entry);
      }

      const amt = Number(o.grandTotal) || 0;
      entry.ordersCount += 1;
      if (o.status === 'Delivered') {
        entry.deliveredCount += 1;
      }
      entry.revenue += amt;
      if (o.paymentMethod === 'COD') {
        entry.codRevenue += amt;
      } else {
        entry.onlineRevenue += amt;
      }

      for (const item of o.items || []) {
        const cat = (
          productCategoryById.get(item.productId) ||
          item.brand ||
          'General'
        ).trim();
        entry.categoryCounts[cat] =
          (entry.categoryCounts[cat] || 0) + (item.quantity || 1);
      }
    }

    let newCustomers7d = 0;
    for (const firstTs of customerFirstOrder.values()) {
      if (firstTs >= sevenDaysAgo) {
        newCustomers7d += 1;
      }
    }

    const cityRows = Array.from(cityMap.values())
      .map((entry) => {
        let topCategory = '—';
        let topCatQty = 0;
        for (const [cat, qty] of Object.entries(entry.categoryCounts)) {
          if (qty > topCatQty) {
            topCatQty = qty;
            topCategory = cat;
          }
        }
        return {
          ...entry,
          topCategory,
        };
      })
      .sort((a, b) => b.revenue - a.revenue);

    return {
      uniqueCustomers: customerFirstOrder.size,
      newCustomers7d,
      cityRows,
    };
  }, [orders, products]);

  const pendingAttentionCount = useMemo(() => {
    const pendingReps = replacementRequests.filter(
      (r) => r.status === 'Pending'
    ).length;
    const unansweredQs = questions.filter((q) => !q.answer?.trim()).length;
    return pendingReps + unansweredQs;
  }, [replacementRequests, questions]);

  const aiAdminSummary = useMemo(
    () => buildHindiAdminSummary(orders, complaints),
    [orders, complaints]
  );

  const openComplaintsCount = useMemo(
    () => complaints.filter((c) => c.status === 'Open').length,
    [complaints]
  );

  if (!isOpen) return null;

  const clearAdminPinTimer = () => {
    if (pinSubmitTimerRef.current !== null) {
      window.clearTimeout(pinSubmitTimerRef.current);
      pinSubmitTimerRef.current = null;
    }
  };

  const unlockWithPin = async (rawCandidate: string) => {
    clearAdminPinTimer();
    if (verifyingPin) return;
    const candidate = rawCandidate.replace(/\D/g, '').slice(0, 6);
    if (candidate.length !== 6) {
      setPinError('कृपया पूरा 6 अंकों का PIN दर्ज करें।');
      return;
    }
    setVerifyingPin(true);
    setPinError('');
    try {
      const result = await verifyPinOnServer('admin', candidate);
      if (result.ok) {
        pinInputRef.current = '';
        setIsUnlocked(true);
        setPinError('');
        setPinInput('');
        setSettingsDraft(storeSettings);
      } else {
        pinInputRef.current = '';
        setPinError(
          result.error || 'गलत पिन! सही 6 अंकों का PIN दर्ज करें।'
        );
        setPinInput('');
      }
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleClaimFirstRunAdminPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const p1 = setupPin.replace(/\D/g, '').slice(0, 6);
    const p2 = setupPinConfirm.replace(/\D/g, '').slice(0, 6);
    if (p1.length !== 6) {
      setPinError('कृपया 6 अंकों (0-9) का नया Admin PIN चुनें।');
      return;
    }
    if (p1 !== p2) {
      setPinError('दोनों PIN मेल नहीं खाते — कृपया दोबारा जांचें।');
      return;
    }
    setVerifyingPin(true);
    setPinError('');
    try {
      const res = await claimFirstRunPinOnServer('admin', p1);
      if (res.ok) {
        setSetupPin('');
        setSetupPinConfirm('');
        setAuthStatus((prev) =>
          prev ? { ...prev, adminConfigured: true } : prev
        );
        setIsUnlocked(true);
        setSettingsDraft(storeSettings);
      } else if (res.alreadyConfigured) {
        setSetupPin('');
        setSetupPinConfirm('');
        setAuthStatus((prev) =>
          prev
            ? { ...prev, adminConfigured: true }
            : {
                adminConfigured: true,
                deliveryConfigured: true,
                adminEnvManaged: false,
                deliveryEnvManaged: false,
                deliveryLocked: false,
                sellerLocked: false,
                deliveryPinVersion: 1,
                deliveryPinLength: 6,
                riders: [],
              }
        );
        setPinError('Admin PIN is already configured. Please sign in with your PIN.');
      } else {
        setPinError(res.error || 'Could not save Admin PIN.');
      }
    } finally {
      setVerifyingPin(false);
    }
  };

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void unlockWithPin(pinInputRef.current || pinInput);
  };

  const handleKeypadDigit = (digit: string) => {
    if (verifyingPin) return;
    const cleanDigit = digit.replace(/\D/g, '').slice(0, 1);
    if (!cleanDigit) return;
    if (pinInputRef.current.length >= 6) return;
    clearAdminPinTimer();
    const next = `${pinInputRef.current}${cleanDigit}`.slice(0, 6);
    pinInputRef.current = next;
    setPinInput(next);
    setPinError('');
    if (next.length === 6) {
      pinSubmitTimerRef.current = window.setTimeout(() => {
        pinSubmitTimerRef.current = null;
        void unlockWithPin(next);
      }, 90);
    }
  };

  const handleAdminPinClear = () => {
    clearAdminPinTimer();
    pinInputRef.current = '';
    setPinInput('');
    setPinError('');
  };

  const handleAdminPinBackspace = () => {
    clearAdminPinTimer();
    const next = pinInputRef.current.slice(0, -1);
    pinInputRef.current = next;
    setPinInput(next);
    setPinError('');
  };

  const handleLockScreenOnly = () => {
    clearAdminPinTimer();
    clearInMemoryAuthToken('admin');
    pinInputRef.current = '';
    setIsUnlocked(false);
    setPinInput('');
    setPinError('');
  };

  const handleLockAndClose = () => {
    clearInMemoryAuthToken('admin');
    setIsUnlocked(false);
    setPinInput('');
    setPinError('');
    onClose();
  };

  const handleSpeakAdminSummary = () => {
    try {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(aiAdminSummary.hindiBrief);
      utter.lang = 'hi-IN';
      utter.rate = 0.98;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore TTS errors
    }
  };

  const commitSettings = (next: StoreSettings) => {
    setSettingsDraft(next);
    onUpdateStoreSettings(next);
  };

  // Feature 9: Clone / Duplicate Product
  const handleCloneProduct = (source: Product) => {
    const cloned: Product = {
      ...source,
      id: `pmm-prod-${Date.now()}`,
      title: `${source.title} (Copy)`,
      rating: 0,
      reviewCount: 0,
      colors: source.colors.map((c, idx) => ({
        ...c,
        id: `clr-copy-${idx}-${Date.now()}`,
        photos: c.photos ? c.photos.map((ph) => ({ ...ph })) : [],
        sizeStock: c.sizeStock ? { ...c.sizeStock } : {},
      })),
    };
    onAddProduct(cloned);
    setEditingProduct(cloned);
    setEditorOpen(true);
  };

  // Feature 13: Quick +5 Restock right from Low Stock Alert
  const handleQuickRestock = (
    productId: string,
    colorIndex: number,
    size: string
  ) => {
    const prod = products.find((p) => p.id === productId);
    if (!prod) return;
    const nextColors = prod.colors.map((c, idx) => {
      if (idx !== colorIndex) return c;
      const prevQty = c.sizeStock?.[size] ?? 0;
      return {
        ...c,
        inStock: true,
        sizeStock: { ...(c.sizeStock || {}), [size]: prevQty + 5 },
      };
    });
    onUpdateProduct(productId, { inStock: true, colors: nextColors });
  };

  // Feature 15: Bulk Price Update
  const handleApplyBulkPrice = (e: React.FormEvent) => {
    e.preventDefault();
    const val = Number(bulkAmount);
    if (!val || val <= 0) return;

    let updatedCount = 0;
    const nextProducts = products.map((p) => {
      const matches =
        bulkScope === 'all' ||
        (bulkScope === 'selected' && selectedProductIds.includes(p.id)) ||
        (bulkScope === 'category' &&
          (p.primaryCategory === bulkCategory ||
            p.categories.includes(bulkCategory)));

      if (!matches) return p;
      updatedCount++;

      const delta =
        bulkMode === 'percent' ? Math.round((p.price * val) / 100) : Math.round(val);
      const nextPrice = Math.max(
        1,
        bulkDirection === 'increase' ? p.price + delta : p.price - delta
      );
      const nextMrp = Math.max(nextPrice, p.mrp);
      const nextDiscount =
        nextMrp > nextPrice
          ? Math.round(((nextMrp - nextPrice) / nextMrp) * 100)
          : 0;
      return {
        ...p,
        price: nextPrice,
        mrp: nextMrp,
        discountPercent: nextDiscount,
      };
    });

    if (updatedCount > 0) {
      onBulkUpdateProducts(nextProducts);
      setBulkNotice(
        `Updated prices for ${updatedCount} product${updatedCount === 1 ? '' : 's'} & synced to Firebase!`
      );
      if (bulkNoticeTimerRef.current) {
        window.clearTimeout(bulkNoticeTimerRef.current);
      }
      bulkNoticeTimerRef.current = window.setTimeout(() => {
        setBulkNotice('');
        bulkNoticeTimerRef.current = null;
      }, 3000);
    }
  };

  // Feature 10: Category & Sub-Category Manager handlers
  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = newCategoryName.trim();
    if (!clean) return;
    if (
      storeSettings.categories.some(
        (c) => c.id.toLowerCase() === clean.toLowerCase()
      )
    ) {
      return;
    }
    const nextCats: CategoryConfig[] = [
      ...storeSettings.categories,
      { id: clean, label: clean, visible: true, subCategories: [] },
    ];
    commitSettings({ ...storeSettings, categories: nextCats });
    setNewCategoryName('');
  };

  const handleMoveCategory = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (
      index === 0 ||
      target <= 0 ||
      target >= storeSettings.categories.length
    ) {
      return;
    }
    const next = [...storeSettings.categories];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    commitSettings({ ...storeSettings, categories: next });
  };

  const handleRenameCategory = (id: string, newLabel: string) => {
    const next = storeSettings.categories.map((c) =>
      c.id === id ? { ...c, label: newLabel } : c
    );
    commitSettings({ ...storeSettings, categories: next });
  };

  const handleToggleCategoryVisible = (id: string) => {
    if (id === 'All') return;
    const next = storeSettings.categories.map((c) =>
      c.id === id ? { ...c, visible: !c.visible } : c
    );
    commitSettings({ ...storeSettings, categories: next });
  };

  const handleAddSubCategory = (catId: string) => {
    const clean = (subInputs[catId] || '').trim();
    if (!clean) return;
    const next = storeSettings.categories.map((c) =>
      c.id === catId && !c.subCategories.includes(clean)
        ? { ...c, subCategories: [...c.subCategories, clean] }
        : c
    );
    commitSettings({ ...storeSettings, categories: next });
    setSubInputs((prev) => ({ ...prev, [catId]: '' }));
  };

  const handleRemoveSubCategory = (catId: string, sub: string) => {
    const next = storeSettings.categories.map((c) =>
      c.id === catId
        ? { ...c, subCategories: c.subCategories.filter((s) => s !== sub) }
        : c
    );
    commitSettings({ ...storeSettings, categories: next });
  };

  // Feature 12: Coupon Maker
  const handleCreateCoupon = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = cpnCode.trim().toUpperCase().replace(/\s+/g, '');
    const val = Math.max(1, Math.round(Number(cpnValue) || 0));
    const minOrd = Math.max(0, Math.round(Number(cpnMinOrder) || 0));
    const maxCap = Math.max(1, Math.round(Number(cpnMaxCap) || 300));
    if (!cleanCode || !val) return;

    const newCpn: CouponCodeDef = {
      id: `cpn-${Date.now()}`,
      code: cleanCode,
      label:
        cpnType === 'percent'
          ? `${val}% OFF (up to ₹${maxCap})`
          : `Flat ₹${val} OFF${minOrd > 0 ? ` above ₹${minOrd}` : ''}`,
      type: cpnType,
      value: val,
      minOrder: minOrd,
      maxDiscount: cpnType === 'percent' ? maxCap : undefined,
      enabled: true,
    };

    const nextCoupons = [
      newCpn,
      ...(storeSettings.coupons || []).filter((c) => c.code !== cleanCode),
    ];
    commitSettings({ ...storeSettings, coupons: nextCoupons });
    setCpnCode('');
  };

  const handleToggleCoupon = (code: string) => {
    const nextCoupons = (storeSettings.coupons || []).map((c) =>
      c.code === code ? { ...c, enabled: c.enabled === false ? true : false } : c
    );
    commitSettings({ ...storeSettings, coupons: nextCoupons });
  };

  const handleDeleteCoupon = (code: string) => {
    const nextCoupons = (storeSettings.coupons || []).filter(
      (c) => c.code !== code
    );
    commitSettings({ ...storeSettings, coupons: nextCoupons });
  };

  // Master Feature Flag Toggle
  const toggleFlag = (key: keyof FeatureFlags) => {
    const next: StoreSettings = {
      ...settingsDraft,
      featureFlags: {
        ...settingsDraft.featureFlags,
        [key]: !settingsDraft.featureFlags[key],
      },
    };
    commitSettings(next);
  };

  const handleSaveThemeAndSettings = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanDays = Math.max(
      1,
      Math.round(Number(settingsDraft.replacementDays) || 7)
    );
    const cleanTemplate =
      settingsDraft.replacementLabelTemplate?.trim() ||
      '{days}-Day Easy Replacement';
    const cleanNoRep =
      settingsDraft.noReplacementLabel?.trim() || 'No Replacement';
    const syncedPolicyLabel =
      settingsDraft.replacementEnabled === false
        ? cleanNoRep
        : cleanTemplate.replace(/\{days\}/gi, String(cleanDays));

    const cleaned: StoreSettings = {
      ...settingsDraft,
      shopName: settingsDraft.shopName.trim() || 'Pankaj Mega Mart',
      orderIdPrefix:
        (settingsDraft.orderIdPrefix || 'PMM')
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '')
          .slice(0, 8) || 'PMM',
      shopAddress:
        settingsDraft.shopAddress?.trim() ||
        'Kasganj, Uttar Pradesh - 207123',
      gstin: (settingsDraft.gstin || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 15),
      supportPhone:
        settingsDraft.supportPhone?.trim() ||
        settingsDraft.whatsappNumber ||
        '+91 80771 13919',
      invoiceGstNote:
        settingsDraft.invoiceGstNote?.trim() ||
        'All prices are inclusive of applicable taxes.',
      freeDeliveryThreshold: Math.max(
        0,
        Math.round(Number(settingsDraft.freeDeliveryThreshold) || 0)
      ),
      deliveryFee: Math.max(
        0,
        Math.round(Number(settingsDraft.deliveryFee) || 0)
      ),
      allDeliveryFree: Boolean(settingsDraft.allDeliveryFree),
      requireDeliveryOtp: settingsDraft.requireDeliveryOtp !== false,
      ownerCallNumber: normalizeIndianPhone10(
        settingsDraft.ownerCallNumber || settingsDraft.supportPhone,
        DEFAULT_OWNER_PHONE_10
      ),
      deliverySupportNumber: settingsDraft.deliverySupportNumber?.trim()
        ? normalizeIndianPhone10(settingsDraft.deliverySupportNumber, '')
        : '',
      lowStockThreshold: Math.max(
        1,
        Math.round(Number(settingsDraft.lowStockThreshold) || 2)
      ),
      whatsappNumber: normalizeIndianPhone91(
        settingsDraft.whatsappNumber,
        '918077113919'
      ),
      ownerEmail:
        settingsDraft.ownerEmail?.trim() || DEFAULT_OWNER_EMAIL,
      telegramBotToken: '',
      telegramChatId:
        settingsDraft.telegramChatId?.trim() || DEFAULT_TELEGRAM_CHAT_ID,
      emailjsServiceId:
        settingsDraft.emailjsServiceId?.trim() || DEFAULT_EMAILJS_SERVICE_ID,
      emailjsTemplateId:
        settingsDraft.emailjsTemplateId?.trim() || DEFAULT_EMAILJS_TEMPLATE_ID,
      emailjsPublicKey:
        settingsDraft.emailjsPublicKey?.trim() || DEFAULT_EMAILJS_PUBLIC_KEY,
      autoTriggerAdminWhatsapp: Boolean(settingsDraft.autoTriggerAdminWhatsapp),
      deliveryPin: undefined,
      upiId: settingsDraft.upiId.trim() || '8077113919@upi',
      replacementEnabled: settingsDraft.replacementEnabled !== false,
      replacementDays: cleanDays,
      replacementLabelTemplate: cleanTemplate,
      noReplacementLabel: cleanNoRep,
      returnPolicy: syncedPolicyLabel,
      cancellationReasons: (settingsDraft.cancellationReasons || [])
        .map((r) => r.trim())
        .filter(Boolean),
    };
    if (!cleaned.codEnabled && !cleaned.upiEnabled) {
      cleaned.codEnabled = true;
    }
    commitSettings(cleaned);
    setSettingsSaved(true);
    if (settingsSavedTimerRef.current) {
      window.clearTimeout(settingsSavedTimerRef.current);
    }
    settingsSavedTimerRef.current = window.setTimeout(() => {
      setSettingsSaved(false);
      settingsSavedTimerRef.current = null;
    }, 2000);
  };

  const archiveDays = storeSettings.autoArchiveDays || 7;
  const [lastCleanupResult, setLastCleanupResult] =
    useState<AiCleanupRunResult | null>(null);
  const [isRunningCleanup, setIsRunningCleanup] = useState(false);
  const autoCleanupRanForOpenRef = useRef(false);

  const handleRunAiCleanupNow = async (): Promise<AiCleanupRunResult> => {
    setIsRunningCleanup(true);
    try {
      const result = runAiAdminAutopilotCleanup({
        complaints,
        orders,
        products,
        storeSettings,
      });

      if (result.spamToDelete.length > 0) {
        onDeleteSpamComplaints(result.spamToDelete);
      }

      if (result.autoResolvedComplaints.length > 0) {
        result.autoResolvedComplaints.forEach((item) => {
          onUpdateComplaint(item.complaintId, {
            status: 'Auto-Resolved by AI',
            aiReply: item.aiReply,
            adminNote: item.aiReply,
            autoResolvedAt: item.resolvedAt,
            resolvedAt: item.resolvedAt,
          });
        });
      }

      if (result.ordersToArchive.length > 0) {
        onArchiveOrders(result.ordersToArchive);
        // Clear stale notification bell alerts if old orders were archived
        setAlertCount(0);
      }

      setLastCleanupResult(result);
      return result;
    } finally {
      setIsRunningCleanup(false);
    }
  };

  // Automatically run 24x7 AI Autopilot cleanup whenever Owner Admin Panel is opened & unlocked
  useEffect(() => {
    if (!isOpen || !isUnlocked) {
      autoCleanupRanForOpenRef.current = false;
      return;
    }
    if (autoCleanupRanForOpenRef.current) return;
    autoCleanupRanForOpenRef.current = true;
    void handleRunAiCleanupNow();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isUnlocked]);

  const returnActionableCount = orders.filter(
    (o) =>
      o.returnRequest?.status === 'Return Requested' ||
      o.returnRequest?.status === 'Picked Up'
  ).length;
  const totalReturnOrdersCount = orders.filter((o) =>
    Boolean(o.returnRequest)
  ).length;

  const filteredOrders =
    statusFilter === 'All'
      ? orders
      : statusFilter === 'Return / Pickup'
        ? orders.filter((o) => Boolean(o.returnRequest))
        : orders.filter((o) => o.status === statusFilter);

  const isOrderActiveReturn = (o: StoreOrder) =>
    o.returnRequest?.status === 'Return Requested' ||
    o.returnRequest?.status === 'Pickup Scheduled' ||
    o.returnRequest?.status === 'Picked Up';

  const activeAndRecentOrders = filteredOrders.filter(
    (o) => isOrderActiveReturn(o) || !isOrderAutoArchiveEligible(o, archiveDays)
  );
  const archivedDeliveredOrders = filteredOrders.filter(
    (o) => !isOrderActiveReturn(o) && isOrderAutoArchiveEligible(o, archiveDays)
  );

  const totalAiResolvedInStore = complaints.filter(
    (c) => c.status === 'Auto-Resolved by AI'
  ).length;

  const sortedSearches = [...searchAnalytics].sort((a, b) => b.count - a.count);

  return (
    <div
      role="region"
      aria-label="Owner Admin Panel"
      className="w-full max-w-full min-h-screen bg-[#D81B60] relative z-10 flex flex-col box-border overflow-x-hidden"
    >
      {!isUnlocked ? (
        /* SERVER-VERIFIED NUMERIC PIN LOCK / FIRST-RUN SETUP SCREEN */
        <div className="flex-1 flex flex-col items-center justify-center p-4 bg-gradient-to-b from-[#AD1457] via-[#C2185B] to-[#880E4F] text-white min-h-screen">
          <div className="w-full max-w-xs space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-9 h-9 rounded-xl bg-[#F43397] flex items-center justify-center shadow-md shrink-0">
                  <Lock className="w-4 h-4 text-white" />
                </span>
                <div className="min-w-0">
                  <h2 className="font-display font-extrabold text-sm sm:text-base truncate">
                    Pankaj Mega Mart
                  </h2>
                  <p className="text-[11px] text-pink-200 font-semibold">
                    {authStatus && !authStatus.adminConfigured
                      ? 'First-Run Setup · अपना नया 6-अंकों का Admin PIN सेट करें'
                      : dedicatedAdminMode
                        ? 'Owner Admin App Mode · Server-Verified PIN'
                        : 'Admin Screen Lock · Server-Verified PIN'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Admin Lock"
                className="pointer-events-auto relative z-30 min-w-[44px] min-h-[44px] w-11 h-11 rounded-xl bg-white/10 active:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {authChecking ? (
              <div className="py-10 text-center text-xs font-bold text-pink-100">
                Checking server authentication status...
              </div>
            ) : authStatus && !authStatus.adminConfigured ? (
              <form
                onSubmit={(e) => void handleClaimFirstRunAdminPin(e)}
                className="space-y-3 bg-white/10 border border-white/20 rounded-2xl p-4"
              >
                <p className="text-xs text-pink-100 leading-relaxed">
                  Set your private 6-digit Owner Admin PIN once. It is securely hashed on the server (or configure <code className="font-mono">ADMIN_PIN</code> in Settings → Secrets).
                </p>
                <div>
                  <label className="block text-[11px] font-bold text-pink-100 mb-1">
                    New 6-Digit Admin PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={setupPin}
                    onChange={(e) => {
                      setSetupPin(e.target.value.replace(/\D/g, '').slice(0, 6));
                      setPinError('');
                    }}
                    placeholder="••••••"
                    className="w-full h-11 px-3 rounded-xl bg-white/15 border border-white/30 text-center text-base font-mono font-bold tracking-[0.3em] text-white placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-[#FFE500]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-pink-100 mb-1">
                    Confirm 6-Digit Admin PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={setupPinConfirm}
                    onChange={(e) => {
                      setSetupPinConfirm(
                        e.target.value.replace(/\D/g, '').slice(0, 6)
                      );
                      setPinError('');
                    }}
                    placeholder="••••••"
                    className="w-full h-11 px-3 rounded-xl bg-white/15 border border-white/30 text-center text-base font-mono font-bold tracking-[0.3em] text-white placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-[#FFE500]"
                  />
                </div>
                {pinError && (
                  <p className="text-xs text-rose-200 bg-rose-500/30 border border-rose-300/40 rounded-xl px-3 py-2 text-center font-bold">
                    {pinError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={verifyingPin}
                  className="w-full min-h-[44px] h-11 rounded-xl bg-[#FFE500] text-[#0F172A] font-extrabold text-sm cursor-pointer disabled:opacity-60"
                >
                  {verifyingPin ? 'Saving PIN...' : 'Set Admin PIN & Unlock'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSetupPin('');
                    setSetupPinConfirm('');
                    setPinError('');
                    setAuthStatus((prev) =>
                      prev ? { ...prev, adminConfigured: true } : prev
                    );
                  }}
                  className="w-full py-1.5 text-[11px] font-bold text-pink-100 hover:text-white underline cursor-pointer"
                >
                  PIN already set? Sign in normally
                </button>
              </form>
            ) : (
              <>
                {/* 6-Dot PIN Indicator */}
                <div className="flex items-center justify-center gap-3 py-2">
                  {Array.from({ length: 6 }).map((_, idx) => {
                    const filled = idx < pinInput.length;
                    return (
                      <span
                        key={idx}
                        className={`w-4 h-4 rounded-full border-2 transition-all ${
                          filled
                            ? 'bg-[#FFE500] border-[#FFE500] scale-110'
                            : 'border-white/50 bg-transparent'
                        }`}
                      />
                    );
                  })}
                </div>

                {pinError && (
                  <p className="text-xs text-rose-200 bg-rose-500/25 border border-rose-300/40 rounded-xl px-3 py-2 text-center font-bold">
                    {pinError}
                  </p>
                )}

                {/* Numeric Keypad Grid */}
                <div className="grid grid-cols-3 gap-2.5">
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                    <button
                      key={digit}
                      type="button"
                      disabled={verifyingPin}
                      onClick={() => handleKeypadDigit(digit)}
                      className="pointer-events-auto relative z-30 h-14 rounded-2xl bg-white/12 hover:bg-white/20 active:bg-[#F43397] text-white font-display font-extrabold text-xl border border-white/15 cursor-pointer touch-manipulation"
                    >
                      {digit}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={handleAdminPinClear}
                    className="pointer-events-auto relative z-30 h-14 rounded-2xl bg-white/10 active:bg-white/25 text-xs font-extrabold text-pink-200 border border-white/15 cursor-pointer touch-manipulation select-none"
                  >
                    Clear
                  </button>
                  <button
                    type="button"
                    disabled={verifyingPin}
                    onClick={() => handleKeypadDigit('0')}
                    className="pointer-events-auto relative z-30 h-14 rounded-2xl bg-white/12 hover:bg-white/20 active:bg-[#F43397] text-white font-display font-extrabold text-xl border border-white/15 cursor-pointer touch-manipulation select-none"
                  >
                    0
                  </button>
                  <button
                    type="button"
                    onClick={handleAdminPinBackspace}
                    aria-label="Backspace"
                    className="pointer-events-auto relative z-30 h-14 rounded-2xl bg-white/10 active:bg-white/25 text-white border border-white/15 flex items-center justify-center cursor-pointer touch-manipulation select-none"
                  >
                    <Delete className="w-5 h-5" />
                  </button>
                </div>

                {/* Direct Keyboard Input Fallback */}
                <form onSubmit={handlePinSubmit} className="flex gap-2 pt-1">
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={6}
                    value={pinInput}
                    onChange={(e) => {
                      clearAdminPinTimer();
                      const clean = e.target.value.replace(/\D/g, '').slice(0, 6);
                      pinInputRef.current = clean;
                      setPinInput(clean);
                      setPinError('');
                      if (clean.length === 6) {
                        pinSubmitTimerRef.current = window.setTimeout(() => {
                          pinSubmitTimerRef.current = null;
                          void unlockWithPin(clean);
                        }, 80);
                      }
                    }}
                    placeholder="Type 6-digit PIN"
                    className="flex-1 min-h-[44px] h-11 px-3 rounded-xl bg-white/10 border border-white/25 text-center text-sm font-bold tracking-[0.25em] text-white placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-[#FFE500]"
                  />
                  <button
                    type="submit"
                    disabled={verifyingPin}
                    className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-4 rounded-xl bg-[#F43397] active:bg-[#D91B7E] disabled:opacity-60 text-white font-extrabold text-xs cursor-pointer touch-manipulation"
                  >
                    {verifyingPin ? '...' : 'Unlock'}
                  </button>
                </form>

                {onOpenSellerPortal && (
                  <button
                    type="button"
                    onClick={onOpenSellerPortal}
                    className="mt-3 w-full min-h-[42px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 border border-teal-400/40 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
                  >
                    <Store className="w-4 h-4 text-[#FFE500] shrink-0" />
                    <span>Seller / Dukandar Login (PIN: 445566)</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        /* FULL OWNER DASHBOARD */
        <div className="bg-[#D81B60] w-full max-w-6xl mx-auto min-h-screen flex flex-col border-x border-white/15">
          {/* Header */}
          <div className="sticky top-0 z-30 px-2.5 sm:px-6 min-h-[56px] py-1.5 bg-[#C2185B] border-b border-white/20 text-white flex items-center justify-between gap-2 shrink-0 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
              <Lock className="w-4 h-4 text-[#FFE500] shrink-0" />
              <div className="min-w-0">
                <h2 className="font-display font-bold text-xs sm:text-base truncate">
                  Pankaj Mega Mart — Owner Admin App
                </h2>
                {dedicatedAdminMode && (
                  <p className="text-[10px] font-bold text-[#FFE500] leading-none hidden sm:block">
                    Dedicated Owner Mode (?mode=admin) · Loud Bell &amp; Hindi Alerts Active
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {/* Live Bell Alert Indicator with Red Notification Counter */}
              <button
                type="button"
                onClick={() => {
                  playAdminLoudOrderAlert(
                    alertBanner?.kind === 'order_cancelled'
                      ? 'order_cancelled'
                      : alertBanner?.kind === 'ai_rejected'
                        ? 'ai_rejected'
                        : alertBanner?.kind === 'refund'
                          ? 'refund'
                          : alertBanner?.kind === 'replacement'
                            ? 'replacement'
                            : alertBanner?.kind === 'order_delivered'
                              ? 'order_delivered'
                              : 'new_order'
                  );
                  setActiveTab('alerts');
                  setAlertCount(0);
                }}
                aria-label="Live Admin Alerts"
                title="View Live Universal Admin Alerts & Test Bell Sound"
                className="relative min-w-[40px] min-h-[40px] w-10 h-10 rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
              >
                <Bell className="w-4 h-4 text-[#FFE500]" />
                {(unreadAdminAlertsCount > 0 ||
                  alertCount > 0 ||
                  openComplaintsCount > 0) && (
                  <span className="absolute -top-1 -right-1 min-w-[19px] h-[19px] px-1 rounded-full bg-red-600 text-white text-[10px] font-extrabold flex items-center justify-center tabular-nums shadow ring-2 ring-white/80">
                    {unreadAdminAlertsCount > 0
                      ? unreadAdminAlertsCount
                      : alertCount > 0
                        ? alertCount
                        : openComplaintsCount}
                  </span>
                )}
              </button>

              {/* 1-Tap Lock Screen Button */}
              <button
                type="button"
                onClick={handleLockScreenOnly}
                className="min-h-[40px] h-10 px-2.5 rounded-lg bg-black/25 hover:bg-black/40 active:scale-[0.98] text-white text-[11px] sm:text-xs font-extrabold inline-flex items-center gap-1 whitespace-nowrap cursor-pointer touch-manipulation"
              >
                <Lock className="w-3.5 h-3.5 text-[#FFE500] shrink-0" />
                <span>Lock Screen</span>
              </button>

              <button
                type="button"
                onClick={handleLockAndClose}
                className="min-h-[40px] h-10 px-2.5 rounded-lg bg-red-600/95 hover:bg-red-700 active:scale-[0.98] text-white text-[11px] sm:text-xs font-extrabold inline-flex items-center gap-1 shadow-2xs whitespace-nowrap cursor-pointer touch-manipulation"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">Lock &amp; Close</span>
                <span className="sm:hidden">Exit</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close Admin Panel"
                title="Close Admin Panel (stays unlocked)"
                className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-lg hover:bg-white/15 active:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* 1-Tap Owner Admin App & Delivery Boy App Shortcut Bar */}
          <div className="px-3 sm:px-6 py-2 bg-[#AD1457] border-b border-white/15 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleCopyRoleShortcut('admin')}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-pink-50 text-[#AD1457] text-[11px] sm:text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
            >
              {copiedAdminShortcut ? (
                <>
                  <Check className="w-3.5 h-3.5 shrink-0" />
                  <span>✅ Admin App लिंक कॉपी हो गया! Home Screen पर सेव करें</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>📲 अपने फ़ोन पर Admin App शॉर्टकट लिंक कॉपी करें</span>
                </>
              )}
            </button>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => handleCopyRoleShortcut('delivery')}
                className="min-h-[36px] px-2.5 py-1 rounded-xl bg-white border border-orange-300 text-orange-900 hover:bg-orange-100 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
              >
                {copiedDeliveryShortcut ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span>Delivery लिंक कॉपी ✅</span>
                  </>
                ) : (
                  <>
                    <Truck className="w-3.5 h-3.5 text-orange-600 shrink-0" />
                    <span>🚚 Delivery Boy App लिंक कॉपी</span>
                  </>
                )}
              </button>
              {onOpenDeliveryApp && (
                <button
                  type="button"
                  onClick={onOpenDeliveryApp}
                  className="min-h-[36px] px-2.5 py-1 rounded-xl bg-slate-900 text-white hover:bg-slate-800 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                >
                  <ExternalLink className="w-3 h-3 shrink-0" />
                  <span>Delivery App खोलें</span>
                </button>
              )}
            </div>
          </div>

          {/* Flashing Live Admin-Only Top Alert Banner (New Order / Delivered / Cancellation / Complaint) */}
          {alertBanner && (
            <div
              role="alert"
              className={`px-3 sm:px-6 py-3 border-b-2 flex items-center justify-between gap-2 animate-pulse ${
                alertBanner.kind === 'order_cancelled'
                  ? 'bg-red-600 border-red-800 text-white'
                  : alertBanner.kind === 'order_delivered'
                    ? 'bg-emerald-600 border-emerald-800 text-white'
                    : 'bg-amber-400 border-amber-600 text-slate-950'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  setActiveTab(alertBanner.targetTab);
                  setAlertBanner(null);
                  setAlertCount(0);
                }}
                className="flex-1 text-left min-w-0 cursor-pointer touch-manipulation"
              >
                <p className="text-xs sm:text-sm font-black truncate">
                  {alertBanner.title}
                </p>
                <p
                  className={`text-[11px] sm:text-xs font-bold truncate ${
                    alertBanner.kind === 'order_cancelled'
                      ? 'text-red-50'
                      : alertBanner.kind === 'order_delivered'
                        ? 'text-emerald-50'
                        : 'text-slate-900'
                  }`}
                >
                  {alertBanner.detail}
                </p>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAlertBanner(null);
                  setAlertCount(0);
                }}
                aria-label="Dismiss alert"
                className="min-w-[40px] min-h-[40px] rounded-xl bg-black/15 flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Persistent AI Master Control Banner — Always Reachable Across Every Admin Tab */}
          <div className="px-3 sm:px-6 py-2 bg-gradient-to-r from-[#FFF5F8] via-pink-50 to-indigo-50 border-b border-pink-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                role="switch"
                aria-checked={storeSettings.aiAutopilotEnabled !== false}
                aria-label="Toggle Auto-System Mode"
                onClick={() =>
                  onUpdateStoreSettings({
                    ...storeSettings,
                    aiAutopilotEnabled:
                      storeSettings.aiAutopilotEnabled === false,
                  })
                }
                className={`relative inline-flex h-6 w-11 min-h-0 items-center rounded-full transition-colors cursor-pointer shrink-0 ${
                  storeSettings.aiAutopilotEnabled !== false
                    ? 'bg-[#D81B60]'
                    : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                    storeSettings.aiAutopilotEnabled !== false
                      ? 'translate-x-6'
                      : 'translate-x-1'
                  }`}
                />
              </button>
              <div className="min-w-0">
                <span className="text-[11px] sm:text-xs font-extrabold text-slate-900 whitespace-nowrap inline-flex items-center gap-1.5">
                  <span>🛡️ ऑटो-सिस्टम मास्टर कंट्रोल</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                      storeSettings.aiAutopilotEnabled !== false
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-200 text-slate-700'
                    }`}
                  >
                    {storeSettings.aiAutopilotEnabled !== false
                      ? 'Autonomous Mode: ACTIVE'
                      : 'PAUSED'}
                  </span>
                </span>
                <span className="hidden lg:inline text-[11px] text-slate-500 tabular-nums ml-2">
                  · {products.length} products · {orders.length} orders · {masterLogs.length} auto actions
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setMasterReportModalOpen('report')}
                className="min-h-[34px] h-8 px-3 rounded-lg bg-gradient-to-r from-indigo-700 to-[#AD1457] hover:opacity-95 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-xs cursor-pointer touch-manipulation"
              >
                <span>📊 आज का संपूर्ण ऑटो-हिसाब (दैनिक ऑटो रिपोर्ट)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('autopilot');
                  setFocusMagicAddKey((k) => k + 1);
                }}
                className="min-h-[34px] h-8 px-3 rounded-lg bg-[#D81B60] hover:bg-[#AD1457] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#FFE500]" />
                <span>स्मार्ट मैजिक ऐड</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('autopilot');
                  setAiStoreUpdateTriggerKey((k) => k + 1);
                }}
                className="min-h-[34px] h-8 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
              >
                <RefreshCw className="w-3.5 h-3.5 text-[#FFE500]" />
                <span>ऑटो-सिस्टम से स्टोर अपडेट करें</span>
              </button>
            </div>
          </div>

          {/* Clean Navigation Tabs */}
          <div className="px-3 sm:px-6 py-2.5 bg-[#C2185B] border-b border-white/20 flex items-center gap-2 overflow-x-auto no-scrollbar shrink-0">
            {[
              {
                id: 'autopilot' as const,
                label: '🤖 ऑटो-सिस्टम मैनेजर (Autopilot)',
                icon: Bot,
              },
              {
                id: 'alerts' as const,
                label: `🔔 Live Alerts (${adminAlerts.length})`,
                icon: Bell,
                badge: unreadAdminAlertsCount > 0 ? unreadAdminAlertsCount : 0,
              },
              {
                id: 'orders' as const,
                label: `Orders (${activeAndRecentOrders.length})`,
                icon: ShoppingBag,
              },
              {
                id: 'sellers' as const,
                label: `🏪 दुकानदार (Sellers)`,
                icon: Store,
                badge: (() => {
                  const localPendingIds = readUnifiedProductsWithPending(products)
                    .filter((p) => isPendingApprovalProduct(p))
                    .map((p) => p.id);
                  const mergedPendingCount = new Set([
                    ...localPendingIds,
                    ...liveFirestorePendingIds,
                  ]).size;
                  const finalPendingCount =
                    syncedSellerPendingCount !== null
                      ? syncedSellerPendingCount
                      : mergedPendingCount;
                  return (
                    finalPendingCount +
                    sellerKycApplications.filter(
                      (k) =>
                        k.status === 'pending_kyc' ||
                        k.status === 'pending_review'
                    ).length
                  );
                })(),
              },
              {
                id: 'wallets' as const,
                label: '👛 वॉलेट प्रबंधन (Wallet Manager)',
                icon: Wallet,
                badge: Object.values(customerWallets).filter(
                  (w) => (w.balance || 0) > 0
                ).length,
              },
              {
                id: 'settlement-audit' as const,
                label: `🧾 हिसाब / Audit (${(storeSettings.dailySettlementBatches || []).length})`,
                icon: FileText,
              },
              {
                id: 'cart-recovery' as const,
                label: `🛒 अधूरे कार्ट (${abandonedCarts.length})`,
                icon: ShoppingCart,
                badge: pendingAbandonedCount > 0 ? pendingAbandonedCount : 0,
              },
              {
                id: 'products' as const,
                label: `Products (${products.length})`,
                icon: Package,
                badge: lowStockAlerts.length > 0 ? lowStockAlerts.length : 0,
              },
              {
                id: 'complaints' as const,
                label: `Complaints (${complaints.length})`,
                icon: ShieldAlert,
                badge: openComplaintsCount > 0 ? openComplaintsCount : 0,
              },
              {
                id: 'analytics' as const,
                label: 'Store Settings',
                icon: Palette,
                badge:
                  pendingDeliveryKycCount > 0 ? pendingDeliveryKycCount : 0,
              },
              {
                id: 'reviews' as const,
                label: `Reviews & Replace`,
                icon: MessageSquare,
                badge: pendingAttentionCount > 0 ? pendingAttentionCount : 0,
              },
              {
                id: 'categories' as const,
                label: 'Categories',
                icon: FolderTree,
              },
              {
                id: 'banners' as const,
                label: 'Banners & Video Ads',
                icon: Megaphone,
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`min-h-[44px] h-11 px-3.5 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer touch-manipulation ${
                    active
                      ? 'bg-white text-[#AD1457] shadow-sm'
                      : 'bg-white/15 text-white border border-white/25 hover:bg-white/25'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{tab.label}</span>
                  {'badge' in tab && tab.badge ? (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                        active
                          ? 'bg-[#D81B60] text-white'
                          : 'bg-[#FFE500] text-slate-900'
                      }`}
                    >
                      {tab.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {/* Tab Content */}
          <div className="flex-1 overflow-y-auto p-3 sm:p-5 bg-[#D81B60]">
            <div className="rounded-2xl bg-white text-slate-900 p-3.5 sm:p-5 shadow-md border border-white/30">
            {/* TAB: LIVE UNIVERSAL ALERTS FEED */}
            {activeTab === 'alerts' && (
              <AdminAlertsFeedTab
                alerts={adminAlerts}
                storeSettings={storeSettings}
                onMarkRead={(ids) => onMarkAdminAlertsRead?.(ids)}
                onDeleteAlert={(id) => onDeleteAdminAlert?.(id)}
                onArchiveAlerts={(ids) => onArchiveAdminAlerts?.(ids)}
                onJumpToSettings={() => setActiveTab('analytics')}
              />
            )}

            {/* TAB: MULTI-VENDOR SELLERS & SHOPS CONTROL */}
            {activeTab === 'sellers' && (
              <AdminSellersTab
                products={products}
                orders={orders}
                storeSettings={storeSettings}
                sellerKycApplications={sellerKycApplications}
                onUpdateLocalSellerKycStatus={onUpdateLocalSellerKycStatus}
                onUpdateStoreSettings={onUpdateStoreSettings}
                onUpdateProduct={onUpdateProduct}
                onAddProduct={onAddProduct}
                onDeleteProduct={onDeleteProduct}
                onPendingCountChange={setSyncedSellerPendingCount}
              />
            )}

            {/* TAB: ADMIN CUSTOMER WALLET MANAGER */}
            {activeTab === 'wallets' && (
              <AdminWalletTab
                wallets={customerWallets}
                orders={orders}
                onAdjustWallet={(payload) =>
                  onAdjustCustomerWallet
                    ? onAdjustCustomerWallet(payload)
                    : { ok: false, message: 'Wallet handler unavailable' }
                }
              />
            )}

            {/* TAB: LAZY-LOADED SETTLEMENT & AUDIT SECTION */}
            {activeTab === 'settlement-audit' && (
              <Suspense
                fallback={
                  <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-xs font-extrabold text-slate-600">
                    हिसाब / Settlement व Audit लोड हो रहा है...
                  </div>
                }
              >
                <AdminSettlementAuditSection
                  orders={orders}
                  storeSettings={storeSettings}
                  onViewInvoice={onViewInvoice}
                />
              </Suspense>
            )}

            {/* TAB 0: AI AUTO-PILOT STORE MANAGER */}
            {activeTab === 'autopilot' && (
              <AdminAutopilotTab
                products={products}
                orders={orders}
                complaints={complaints}
                heroBanners={heroBanners}
                videoAds={videoAds}
                storeSettings={storeSettings}
                onAddProduct={onAddProduct}
                onUpdateProduct={onUpdateProduct}
                onDeleteProduct={onDeleteProduct}
                onBulkUpdateProducts={onBulkUpdateProducts}
                onUpdateHeroBanners={onUpdateHeroBanners}
                onUpdateVideoAds={onUpdateVideoAds}
                onUpdateStoreSettings={onUpdateStoreSettings}
                onRunAiCleanupNow={handleRunAiCleanupNow}
                lastCleanupResult={lastCleanupResult}
                isRunningCleanup={isRunningCleanup}
                onOpenPromoForProduct={openPromoForProduct}
                abandonedCartsPendingCount={pendingAbandonedCount}
                onJumpToCartRecovery={() => setActiveTab('cart-recovery')}
                onJumpToTab={(tab) => setActiveTab(tab)}
                onEditProductManually={(prod) => {
                  setEditingProduct(prod);
                  setEditorOpen(true);
                }}
                autoTriggerStoreUpdateKey={aiStoreUpdateTriggerKey}
                focusMagicAddKey={focusMagicAddKey}
                sellerKycApplications={sellerKycApplications}
                onUpdateLocalSellerKycStatus={onUpdateLocalSellerKycStatus}
                deliveryKycApplications={deliveryKycApplications}
                masterLogs={masterLogs}
                isRunningMasterCycle={isRunningMasterCycle}
                onRunMasterCycleNow={onRunMasterCycleNow}
                onOpenMasterReportModal={(sec = 'report') =>
                  setMasterReportModalOpen(sec)
                }
                onUpdateComplaint={onUpdateComplaint}
                onUpdateOrderTrackingNote={onUpdateOrderTrackingNote}
                onAssignOrderRider={onAssignOrderRider}
                onResolveSecurityFlag={onResolveSecurityFlag}
                onJumpToOrder={(_oid) => {
                  setStatusFilter('All');
                  setActiveTab('orders');
                }}
                onAppendMasterLogs={onAppendMasterLogs}
              />
            )}

            {/* TAB 1B: ABANDONED CART RECOVERY LIST */}
            {activeTab === 'cart-recovery' && (
              <div className="space-y-4 max-w-4xl mx-auto">
                <div className="rounded-2xl bg-gradient-to-r from-amber-50 via-white to-orange-50 border-2 border-amber-200 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display font-extrabold text-base sm:text-lg text-amber-950">
                      🛒 अधूरे ऑर्डर / कार्ट ग्राहक (Cart Recovery)
                    </h3>
                    <p className="text-xs text-amber-900 mt-0.5">
                      जिन ग्राहकों ने Checkout में नाम/नंबर भरा पर ऑर्डर पूरा नहीं किया — 1 टैप में उन्हें कूपन <strong>ZIVKO50</strong> वाला WhatsApp रिमाइंडर भेजें।
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs font-extrabold">
                    <span className="px-3 py-1.5 rounded-xl bg-amber-600 text-white">
                      Pending: {pendingAbandonedCount}
                    </span>
                    <span className="px-3 py-1.5 rounded-xl bg-emerald-100 text-emerald-800">
                      Recovered:{' '}
                      {abandonedCarts.filter((c) => c.status === 'Recovered').length}
                    </span>
                  </div>
                </div>

                {abandonedCarts.length === 0 ? (
                  <div className="rounded-2xl bg-white border border-gray-200 p-8 text-center space-y-2">
                    <ShoppingCart className="w-10 h-10 text-gray-300 mx-auto" />
                    <p className="font-display font-bold text-sm text-gray-800">
                      अभी कोई अधूरा कार्ट रिकॉर्ड नहीं है
                    </p>
                    <p className="text-xs text-gray-500 max-w-md mx-auto">
                      जैसे ही कोई ग्राहक अपने कार्ट में सामान डालकर Checkout में मोबाइल नंबर दर्ज करेगा और ऑर्डर छोड़ेगा, वह यहाँ अपने आप सेव हो जाएगा।
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {abandonedCarts.map((cartRec) => {
                      const recoveryMsg = buildAbandonedCartRecoveryMessage(
                        cartRec,
                        storeSettings
                      );
                      const waUrl = buildRecoveryWhatsAppUrl(
                        cartRec.customerMobile,
                        recoveryMsg
                      );
                      const isRecovered = cartRec.status === 'Recovered';
                      return (
                        <div
                          key={cartRec.id}
                          className={`rounded-2xl border p-4 space-y-3 ${
                            isRecovered
                              ? 'bg-emerald-50/40 border-emerald-200'
                              : 'bg-white border-amber-200 shadow-xs'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-display font-extrabold text-sm sm:text-base text-gray-900">
                                  {cartRec.customerName || 'Customer'}
                                </p>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                    isRecovered
                                      ? 'bg-emerald-600 text-white'
                                      : 'bg-amber-500 text-white'
                                  }`}
                                >
                                  {isRecovered ? '✅ Recovered' : '⏳ Pending Cart'}
                                </span>
                                {cartRec.lastRemindedAt && (
                                  <span className="px-2 py-0.5 rounded-full bg-green-100 text-green-800 text-[10px] font-bold">
                                    रिमाइंडर भेजा: {cartRec.lastRemindedAt}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs text-gray-600 mt-0.5 tabular-nums">
                                📞 +91 {cartRec.customerMobile} · 🕒 {cartRec.updatedAt}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-base font-extrabold text-[#F43397] tabular-nums">
                                {formatINR(cartRec.cartTotal)}
                              </p>
                              <p className="text-[11px] text-gray-500">
                                {cartRec.items.reduce((s, i) => s + i.quantity, 0)} आइटम
                              </p>
                            </div>
                          </div>

                          <div className="space-y-1.5 bg-gray-50/80 rounded-xl p-2.5 border border-gray-100">
                            {cartRec.items.map((it, i) => (
                              <div
                                key={`${it.productId}-${i}`}
                                className="flex items-center justify-between gap-2 text-xs"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  {it.image && (
                                    <img
                                      src={it.image}
                                      alt=""
                                      className="w-8 h-8 rounded-md object-cover border border-gray-200 shrink-0"
                                      loading="lazy"
                                      decoding="async"
                                    />
                                  )}
                                  <span className="font-semibold text-gray-900 truncate">
                                    {it.title}{' '}
                                    <span className="text-gray-500 font-normal">
                                      ({it.selectedColor}, {it.selectedSize}) × {it.quantity}
                                    </span>
                                  </span>
                                </div>
                                <span className="font-bold text-gray-900 shrink-0 tabular-nums">
                                  {formatINR(it.lineTotal)}
                                </span>
                              </div>
                            ))}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => {
                                const nowStr = new Date().toLocaleTimeString('en-IN', {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                });
                                onUpdateAbandonedCart?.(cartRec.id, {
                                  status: cartRec.status,
                                  lastRemindedAt: nowStr,
                                });
                              }}
                              className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5"
                            >
                              <MessageCircle className="w-4 h-4 shrink-0" />
                              <span>📲 WhatsApp पर ऑफ़र भेजें (ZIVKO50)</span>
                            </a>

                            {!isRecovered && onUpdateAbandonedCart && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateAbandonedCart(cartRec.id, {
                                    status: 'Recovered',
                                  })
                                }
                                className="min-h-[42px] px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Recovered</span>
                              </button>
                            )}

                            {onDeleteAbandonedCart && (
                              <button
                                type="button"
                                onClick={() => onDeleteAbandonedCart(cartRec.id)}
                                aria-label="Delete abandoned cart"
                                className="min-h-[42px] w-10 rounded-xl border border-red-200 text-red-600 hover:bg-red-50 flex items-center justify-center cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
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

            {/* TAB 1: ORDERS MANAGER + AI ADMIN SUMMARY + SALES DASHBOARD */}
            {activeTab === 'orders' && (
              <div className="space-y-5">
                {/* AI Admin Summary Card in Hindi */}
                <div className="rounded-2xl bg-gradient-to-br from-[#FFF1F7] via-white to-[#FFF7ED] border-2 border-[#F43397]/30 p-3.5 sm:p-4 space-y-3 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-8 h-8 rounded-xl bg-gradient-to-r from-[#F43397] to-[#FB641B] text-white flex items-center justify-center shrink-0">
                        <Sparkles className="w-4 h-4 text-[#FFE500]" />
                      </span>
                      <div>
                        <h3 className="font-display font-extrabold text-sm text-slate-900">
                          ऑटो-सिस्टम सारांश (हिंदी रिपोर्ट)
                        </h3>
                        <p className="text-[11px] font-semibold text-[#F43397]">
                          Live Firestore Business Overview
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={handleSpeakAdminSummary}
                      className="min-h-[38px] px-3 rounded-xl bg-[#F43397] active:bg-[#D91B7E] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                    >
                      <Volume2 className="w-3.5 h-3.5 text-[#FFE500]" />
                      <span>हिंदी में सुनें</span>
                    </button>
                  </div>

                  <p className="text-xs sm:text-sm font-semibold text-slate-800 leading-relaxed bg-white/90 rounded-xl p-3 border border-pink-100">
                    {aiAdminSummary.hindiBrief}
                  </p>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                    <div className="p-2.5 rounded-xl bg-white border border-pink-100">
                      <p className="text-[10px] font-bold uppercase text-slate-500">
                        आज के ऑर्डर
                      </p>
                      <p className="font-display font-extrabold text-lg text-[#F43397] tabular-nums">
                        {aiAdminSummary.todayOrdersCount}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white border border-emerald-100">
                      <p className="text-[10px] font-bold uppercase text-slate-500">
                        कुल कमाई
                      </p>
                      <p className="font-display font-extrabold text-lg text-emerald-700 tabular-nums">
                        {formatINR(aiAdminSummary.totalRevenue)}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white border border-indigo-200">
                      <p className="text-[10px] font-bold uppercase text-slate-500">
                        नए / कुल ग्राहक
                      </p>
                      <p className="font-display font-extrabold text-lg text-indigo-700 tabular-nums">
                        +{customerAndCityAnalytics.newCustomers7d}{' '}
                        <span className="text-xs font-bold text-slate-500">
                          / {customerAndCityAnalytics.uniqueCustomers}
                        </span>
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white border border-amber-200">
                      <p className="text-[10px] font-bold uppercase text-slate-500">
                        पेंडिंग ऑर्डर
                      </p>
                      <p className="font-display font-extrabold text-lg text-amber-700 tabular-nums">
                        {aiAdminSummary.pendingOrdersCount}
                      </p>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white border border-rose-200">
                      <p className="text-[10px] font-bold uppercase text-slate-500">
                        कैंसिल ऑर्डर
                      </p>
                      <p className="font-display font-extrabold text-lg text-rose-700 tabular-nums">
                        {aiAdminSummary.cancelledOrdersCount}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTab('complaints')}
                      className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-left cursor-pointer touch-manipulation"
                    >
                      <p className="text-[10px] font-bold uppercase text-rose-700">
                        ओपन शिकायतें →
                      </p>
                      <p className="font-display font-extrabold text-lg text-rose-800 tabular-nums">
                        {aiAdminSummary.openComplaintsCount}
                      </p>
                    </button>
                  </div>
                </div>

                {/* Feature 48: Live Admin Sales & Earnings Dashboard */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-display font-bold text-sm text-[#231713] flex items-center gap-1.5">
                      <TrendingUp className="w-4 h-4 text-[#15803D]" />
                      <span>Live Sales &amp; Earnings Dashboard</span>
                    </h3>
                    <span className="text-[11px] font-semibold text-[#795548] tabular-nums">
                      COD: {formatINR(salesStats.codRevenue)} · UPI:{' '}
                      {formatINR(salesStats.upiRevenue)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
                    <div className="p-3.5 rounded-xl bg-[#3E2723] text-[#FFFDF9]">
                      <p className="text-[11px] uppercase tracking-wider text-[#FACC15] font-bold">
                        Today&apos;s Sales
                      </p>
                      <p className="font-display font-extrabold text-xl mt-0.5 tabular-nums">
                        {formatINR(salesStats.today.revenue)}
                      </p>
                      <p className="text-[11px] text-[#E7DDD5] mt-0.5">
                        {salesStats.today.validOrders} orders ·{' '}
                        {salesStats.today.cancelled} cancelled
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6]">
                      <p className="text-[11px] uppercase tracking-wider text-[#795548] font-bold">
                        Weekly (7 Days)
                      </p>
                      <p className="font-display font-extrabold text-xl text-[#231713] mt-0.5 tabular-nums">
                        {formatINR(salesStats.weekly.revenue)}
                      </p>
                      <p className="text-[11px] text-[#5D4037] mt-0.5">
                        {salesStats.weekly.validOrders} orders ·{' '}
                        {salesStats.weekly.cancelled} cancelled
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6]">
                      <p className="text-[11px] uppercase tracking-wider text-[#795548] font-bold">
                        Monthly (30 Days)
                      </p>
                      <p className="font-display font-extrabold text-xl text-[#231713] mt-0.5 tabular-nums">
                        {formatINR(salesStats.monthly.revenue)}
                      </p>
                      <p className="text-[11px] text-[#5D4037] mt-0.5">
                        {salesStats.monthly.validOrders} orders ·{' '}
                        {salesStats.monthly.cancelled} cancelled
                      </p>
                    </div>
                    <div className="p-3.5 rounded-xl bg-red-50 border border-red-200">
                      <p className="text-[11px] uppercase tracking-wider text-red-700 font-bold">
                        Cancelled Orders
                      </p>
                      <p className="font-display font-extrabold text-xl text-red-800 mt-0.5 tabular-nums">
                        {salesStats.totalCancelled}
                      </p>
                      <p className="text-[11px] text-red-700 mt-0.5">
                        Out of {orders.length} total orders
                      </p>
                    </div>
                  </div>
                </div>

                {/* Sales & City-Wise Analytics Reports */}
                <div className="p-3.5 sm:p-4 rounded-2xl bg-gradient-to-br from-slate-50 via-white to-indigo-50/60 border border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-display font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
                        <span>🏙️ शहर-वार बिक्री व एनालिटिक्स रिपोर्ट (Sales &amp; City-Wise Analytics)</span>
                      </h3>
                      <p className="text-[11px] text-slate-600">
                        कुल {customerAndCityAnalytics.cityRows.length} शहर सक्रिय ·{' '}
                        {customerAndCityAnalytics.uniqueCustomers} यूनिक ग्राहक (पिछले 7 दिन में{' '}
                        {customerAndCityAnalytics.newCustomers7d} नए)
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-900 text-[11px] font-extrabold">
                      शहर-वार लाइव रिपोर्ट
                    </span>
                  </div>

                  {customerAndCityAnalytics.cityRows.length === 0 ? (
                    <p className="text-xs font-semibold text-slate-500 bg-white rounded-xl p-3 border border-slate-200">
                      अभी किसी शहर से ऑर्डर रिकॉर्ड उपलब्ध नहीं हैं।
                    </p>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-100 text-slate-700 font-extrabold border-b border-slate-200">
                            <th className="p-2.5">शहर (City)</th>
                            <th className="p-2.5 text-right">ऑर्डर</th>
                            <th className="p-2.5 text-right">डिलीवर्ड</th>
                            <th className="p-2.5 text-right">COD</th>
                            <th className="p-2.5 text-right">Online / UPI</th>
                            <th className="p-2.5">टॉप कैटेगरी</th>
                            <th className="p-2.5 text-right">कुल बिक्री</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {customerAndCityAnalytics.cityRows.slice(0, 8).map((row) => (
                            <tr key={row.city} className="hover:bg-slate-50">
                              <td className="p-2.5 font-extrabold text-slate-900">
                                {row.city}
                              </td>
                              <td className="p-2.5 text-right font-bold tabular-nums">
                                {row.ordersCount}
                              </td>
                              <td className="p-2.5 text-right font-bold text-emerald-700 tabular-nums">
                                {row.deliveredCount}
                              </td>
                              <td className="p-2.5 text-right text-slate-700 tabular-nums">
                                {formatINR(row.codRevenue)}
                              </td>
                              <td className="p-2.5 text-right text-indigo-700 font-bold tabular-nums">
                                {formatINR(row.onlineRevenue)}
                              </td>
                              <td className="p-2.5 font-semibold text-slate-700">
                                {row.topCategory}
                              </td>
                              <td className="p-2.5 text-right font-black text-slate-900 tabular-nums">
                                {formatINR(row.revenue)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Quick Pending Replacement Requests Alert Strip */}
                {replacementRequests.some((r) => r.status === 'Pending') && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                        <RefreshCw className="w-4 h-4 text-amber-700" />
                        <span>
                          Pending Replacement Requests (
                          {
                            replacementRequests.filter(
                              (r) => r.status === 'Pending'
                            ).length
                          }
                          )
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('reviews')}
                        className="text-xs font-bold underline text-[#3E2723]"
                      >
                        Manage All
                      </button>
                    </div>
                    {replacementRequests
                      .filter((r) => r.status === 'Pending')
                      .slice(0, 3)
                      .map((req) => (
                        <div
                          key={req.id}
                          className="p-2.5 rounded-lg bg-white border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-bold text-[#231713]">
                              {req.orderId} · {req.itemTitle}
                              {req.requestedSize
                                ? ` (Want Size ${req.requestedSize})`
                                : ''}
                            </p>
                            <p className="text-[#5D4037]">
                              {req.customerName} ({req.customerMobile}) —{' '}
                              {req.requestedReason}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateReplacementRequest(req.id, 'Approved')
                              }
                              className="h-8 px-3 rounded-lg bg-[#15803D] text-white font-bold"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateReplacementRequest(req.id, 'Rejected')
                              }
                              className="h-8 px-3 rounded-lg bg-red-600 text-white font-bold"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                  </div>
                )}

                {/* Today's Delivery Boy COD Cash Ledger & 1-Tap Settlement Bar */}
                {(() => {
                  const now = new Date();
                  const isToday = (ts?: number) => {
                    if (!ts) return false;
                    const d = new Date(ts);
                    return (
                      d.getFullYear() === now.getFullYear() &&
                      d.getMonth() === now.getMonth() &&
                      d.getDate() === now.getDate()
                    );
                  };
                  const deliveredCodToday = orders.filter(
                    (o) =>
                      o.status === 'Delivered' &&
                      o.paymentMethod === 'COD' &&
                      isToday(o.deliveredAt || o.createdTimestamp)
                  );
                  const collectedToday = deliveredCodToday.reduce(
                    (sum, o) => sum + (o.grandTotal || 0),
                    0
                  );
                  const unsettledCodOrders = orders.filter(
                    (o) =>
                      o.status === 'Delivered' &&
                      o.paymentMethod === 'COD' &&
                      !o.codCashSettled
                  );
                  const unsettledAmount = unsettledCodOrders.reduce(
                    (sum, o) => sum + (o.grandTotal || 0),
                    0
                  );
                  const settledToday = deliveredCodToday
                    .filter((o) => o.codCashSettled)
                    .reduce((sum, o) => sum + (o.grandTotal || 0), 0);

                  const riderCodBreakdown = Array.from(
                    unsettledCodOrders
                      .reduce((acc, o) => {
                        const riderLabel =
                          o.codCollectedByRiderName ||
                          o.deliveredByRiderName ||
                          'Unassigned Rider';
                        acc.set(
                          riderLabel,
                          (acc.get(riderLabel) || 0) + (o.grandTotal || 0)
                        );
                        return acc;
                      }, new Map<string, number>())
                      .entries()
                  );

                  return (
                    <div className="p-3.5 sm:p-4 rounded-xl bg-amber-50/90 border-2 border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <p className="text-xs sm:text-sm font-extrabold text-amber-950 flex items-center gap-1.5">
                          <Wallet className="w-4 h-4 text-amber-700 shrink-0" />
                          <span>
                            डिलीवरी बॉय COD नकद हिसाब (COD Cash Ledger)
                          </span>
                        </p>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-bold text-amber-900 tabular-nums">
                          <span>
                            आज का कुल COD कैश:{' '}
                            <strong className="text-slate-900">
                              {formatINR(collectedToday)}
                            </strong>{' '}
                            ({deliveredCodToday.length} ऑर्डर)
                          </span>
                          <span>
                            जमा बाकी (Unsettled):{' '}
                            <strong className="text-red-700">
                              {formatINR(unsettledAmount)}
                            </strong>{' '}
                            ({unsettledCodOrders.length})
                          </span>
                          <span>
                            आज जमा हुआ (Settled):{' '}
                            <strong className="text-emerald-700">
                              {formatINR(settledToday)}
                            </strong>
                          </span>
                        </div>
                        {riderCodBreakdown.length > 0 && (
                          <div className="flex flex-wrap items-center gap-1.5 pt-1">
                            {riderCodBreakdown.map(([riderLabel, amt]) => (
                              <span
                                key={riderLabel}
                                className="px-2 py-0.5 rounded-md bg-white border border-amber-300 text-[11px] font-extrabold text-amber-950 tabular-nums"
                              >
                                🛵 {riderLabel}: {formatINR(amt)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={
                          unsettledCodOrders.length === 0 || !onSettleCodCash
                        }
                        onClick={() =>
                          onSettleCodCash?.(
                            unsettledCodOrders.map((o) => o.orderId)
                          )
                        }
                        className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-200 disabled:text-emerald-800 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs shrink-0 cursor-pointer disabled:cursor-default touch-manipulation"
                      >
                        <span>
                          {unsettledCodOrders.length > 0
                            ? `✅ नकद हिसाब जमा किया (Settle ${formatINR(unsettledAmount)})`
                            : '✅ नकद हिसाब पूरा जमा (All Settled)'}
                        </span>
                      </button>
                    </div>
                  );
                })()}

                {/* Automated Rider Dispatch: Duty Status, Zone/Pincode & Load/Cash/Return Limits */}
                {deliveryBoysList.length > 0 && (() => {
                  const onlineCount = deliveryBoysList.filter((r) => {
                    const p = getRiderDispatchProfile(
                      r.id,
                      storeSettings.riderDispatchProfiles,
                      r.active
                    );
                    return r.active && p.dutyStatus === 'online' && p.allowNewOrders;
                  }).length;
                  const fallbackOrdersCount = orders.filter(
                    (o) =>
                      !o.archived &&
                      o.status !== 'Delivered' &&
                      o.status !== 'Cancelled' &&
                      (o.deliveryStatus === 'Transfer Requested' ||
                        !(o.assignedDeliveryBoyId || o.assignedRiderId))
                  ).length;
                  const fallbackReturnsCount = orders.filter(
                    (o) =>
                      o.returnRequest &&
                      o.returnRequest.status !== 'Completed' &&
                      o.returnRequest.status !== 'Rejected' &&
                      (o.returnRequest.deliveryStatus === 'Transfer Requested' ||
                        !(
                          o.returnRequest.pickupRiderId ||
                          o.returnRequest.assignedDeliveryBoyId
                        ))
                  ).length;
                  return (
                    <div className="rounded-2xl bg-indigo-50/70 border border-indigo-200 overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setDispatchManagerOpen((v) => !v)}
                        className="w-full min-h-[48px] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left cursor-pointer hover:bg-indigo-100/60 touch-manipulation"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs sm:text-sm font-extrabold text-indigo-950">
                            🛵 राइडर डिस्पैच व ज़ोन मैनेजर ({onlineCount}/{deliveryBoysList.length} ऑनलाइन)
                          </span>
                          {(fallbackOrdersCount > 0 || fallbackReturnsCount > 0) && (
                            <span className="px-2 py-0.5 rounded-md bg-amber-200 text-amber-950 text-[10px] font-extrabold">
                              फ़ॉलबैक कतार: {fallbackOrdersCount} ऑर्डर · {fallbackReturnsCount} रिटर्न
                            </span>
                          )}
                        </div>
                        <span className="text-xs font-extrabold text-indigo-800">
                          {dispatchManagerOpen ? 'बंद करें ▲' : 'ज़ोन व लिमिट बदलें ▼'}
                        </span>
                      </button>
                      {dispatchManagerOpen && (
                        <div className="p-3 pt-0 overflow-x-auto">
                          <table className="w-full min-w-[760px] text-xs bg-white rounded-xl border border-indigo-200 overflow-hidden">
                            <thead className="bg-indigo-100/70 text-indigo-950 font-extrabold">
                              <tr>
                                <th className="p-2 text-left">राइडर</th>
                                <th className="p-2 text-left">ड्यूटी स्थिति</th>
                                <th className="p-2 text-center">नए ऑर्डर</th>
                                <th className="p-2 text-left">ज़ोन / पिनकोड (कॉमा से)</th>
                                <th className="p-2 text-center">मैक्स लोड</th>
                                <th className="p-2 text-center">कैश लिमिट (₹)</th>
                                <th className="p-2 text-center">रिटर्न लिमिट</th>
                                <th className="p-2 text-left">लाइव भार</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {deliveryBoysList.map((boy) => {
                                const profile = getRiderDispatchProfile(
                                  boy.id,
                                  storeSettings.riderDispatchProfiles,
                                  boy.active
                                );
                                const load = computeRiderLoadStats(
                                  boy.id,
                                  boy.name,
                                  orders
                                );
                                const isOverLoad =
                                  load.totalActiveLoad >= profile.maxActiveLoad;
                                const isOverCash =
                                  load.unsettledCash >= profile.maxCashLimit;
                                const isOverReturn =
                                  load.pendingHandoverReturns >=
                                  profile.maxReturnLimit;
                                return (
                                  <tr
                                    key={boy.id}
                                    className={
                                      !boy.active ||
                                      profile.dutyStatus === 'blocked'
                                        ? 'bg-rose-50/50'
                                        : profile.dutyStatus === 'offline'
                                          ? 'bg-slate-50/80 text-slate-500'
                                          : ''
                                    }
                                  >
                                    <td className="p-2 font-extrabold text-slate-900">
                                      <div>{boy.name}</div>
                                      <div className="text-[10px] font-mono font-bold text-slate-500">
                                        {boy.mobileMasked}
                                      </div>
                                    </td>
                                    <td className="p-2">
                                      <select
                                        value={profile.dutyStatus}
                                        disabled={!boy.active}
                                        onChange={(e) =>
                                          handleUpdateRiderDispatchProfile(
                                            boy.id,
                                            boy.active,
                                            {
                                              dutyStatus: e.target
                                                .value as RiderDutyStatus,
                                            }
                                          )
                                        }
                                        aria-label={`${boy.name} ड्यूटी स्थिति`}
                                        className="h-9 px-2 rounded-lg border border-slate-300 bg-white text-[11px] font-bold"
                                      >
                                        <option value="online">🟢 ऑनलाइन</option>
                                        <option value="offline">⚪ ऑफ़लाइन</option>
                                        <option value="blocked">🔴 ब्लॉक</option>
                                      </select>
                                    </td>
                                    <td className="p-2 text-center">
                                      <button
                                        type="button"
                                        disabled={!boy.active}
                                        onClick={() =>
                                          handleUpdateRiderDispatchProfile(
                                            boy.id,
                                            boy.active,
                                            {
                                              allowNewOrders:
                                                !profile.allowNewOrders,
                                            }
                                          )
                                        }
                                        className={`h-8 px-2.5 rounded-lg text-[10px] font-extrabold border cursor-pointer disabled:opacity-50 ${
                                          profile.allowNewOrders
                                            ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                            : 'bg-rose-50 border-rose-300 text-rose-900'
                                        }`}
                                      >
                                        {profile.allowNewOrders
                                          ? 'चालू (Allow)'
                                          : 'बंद (Block)'}
                                      </button>
                                    </td>
                                    <td className="p-2">
                                      <input
                                        type="text"
                                        defaultValue={profile.zones.join(', ')}
                                        onBlur={(e) =>
                                          handleUpdateRiderDispatchProfile(
                                            boy.id,
                                            boy.active,
                                            {
                                              zones: e.target.value
                                                .split(',')
                                                .map((z) => z.trim())
                                                .filter(Boolean),
                                            }
                                          )
                                        }
                                        placeholder="247667, Roorkee"
                                        className="w-40 h-9 px-2 rounded-lg border border-slate-300 text-[11px] font-semibold"
                                      />
                                    </td>
                                    <td className="p-2 text-center">
                                      <input
                                        type="number"
                                        min={1}
                                        max={40}
                                        value={profile.maxActiveLoad}
                                        onChange={(e) =>
                                          handleUpdateRiderDispatchProfile(
                                            boy.id,
                                            boy.active,
                                            {
                                              maxActiveLoad: Math.max(
                                                1,
                                                Number(e.target.value) || 1
                                              ),
                                            }
                                          )
                                        }
                                        className="w-16 h-9 px-2 rounded-lg border border-slate-300 text-[11px] font-bold text-center tabular-nums"
                                      />
                                    </td>
                                    <td className="p-2 text-center">
                                      <input
                                        type="number"
                                        min={0}
                                        step={500}
                                        value={profile.maxCashLimit}
                                        onChange={(e) =>
                                          handleUpdateRiderDispatchProfile(
                                            boy.id,
                                            boy.active,
                                            {
                                              maxCashLimit: Math.max(
                                                0,
                                                Number(e.target.value) || 0
                                              ),
                                            }
                                          )
                                        }
                                        className="w-20 h-9 px-2 rounded-lg border border-slate-300 text-[11px] font-bold text-center tabular-nums"
                                      />
                                    </td>
                                    <td className="p-2 text-center">
                                      <input
                                        type="number"
                                        min={1}
                                        max={30}
                                        value={profile.maxReturnLimit}
                                        onChange={(e) =>
                                          handleUpdateRiderDispatchProfile(
                                            boy.id,
                                            boy.active,
                                            {
                                              maxReturnLimit: Math.max(
                                                1,
                                                Number(e.target.value) || 1
                                              ),
                                            }
                                          )
                                        }
                                        className="w-16 h-9 px-2 rounded-lg border border-slate-300 text-[11px] font-bold text-center tabular-nums"
                                      />
                                    </td>
                                    <td className="p-2 text-[10px] font-bold space-y-0.5 tabular-nums">
                                      <div
                                        className={
                                          isOverLoad
                                            ? 'text-rose-700 font-extrabold'
                                            : 'text-slate-800'
                                        }
                                      >
                                        लोड: {load.activeDeliveries}+{load.activePickups}/{profile.maxActiveLoad}
                                      </div>
                                      <div
                                        className={
                                          isOverCash
                                            ? 'text-rose-700 font-extrabold'
                                            : 'text-slate-600'
                                        }
                                      >
                                        Cash: {formatINR(load.unsettledCash)}
                                      </div>
                                      <div
                                        className={
                                          isOverReturn
                                            ? 'text-rose-700 font-extrabold'
                                            : 'text-slate-600'
                                        }
                                      >
                                        रिटर्न: {load.pendingHandoverReturns}/{profile.maxReturnLimit}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                          <p className="text-[11px] text-indigo-900/80 font-semibold mt-2">
                            ऑफ़लाइन, ब्लॉक, नए ऑर्डर बंद, या ओवर-लिमिट राइडर को ऑटो-सिस्टम अपने-आप छोड़कर अगले योग्य राइडर को चुनता है।
                          </p>
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div className="flex flex-wrap items-center gap-2">
                  {(() => {
                    const staleForRiderIds = orders
                      .filter(
                        (o) =>
                          !o.riderArchived &&
                          (o.status === 'Delivered' ||
                            o.status === 'Cancelled' ||
                            o.status === 'Refund Initiated' ||
                            o.status === 'Replacement Ordered' ||
                            o.archived ||
                            o.returnRequest?.status === 'Picked Up' ||
                            o.returnRequest?.status === 'Completed')
                      )
                      .map((o) => o.orderId);
                    if (
                      staleForRiderIds.length === 0 ||
                      !onBulkArchiveRiderOrders
                    ) {
                      return null;
                    }
                    return (
                      <button
                        type="button"
                        onClick={() =>
                          void onBulkArchiveRiderOrders(
                            staleForRiderIds,
                            'Admin Bulk Archive'
                          )
                        }
                        className="min-h-[44px] h-11 px-3.5 rounded-lg text-xs font-extrabold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer touch-manipulation bg-slate-900 hover:bg-slate-800 text-white border border-slate-700 shadow-xs"
                        title="ये ऑर्डर एडमिन, ऑडिट और पेआउट हिसाब में सुरक्षित रहेंगे — केवल राइडर की एक्टिव स्क्रीन से हटकर History में जाएंगे।"
                      >
                        <span>
                          🧹 राइडर स्क्रीन से पुराने ऑर्डर हटाएँ ({staleForRiderIds.length})
                        </span>
                      </button>
                    );
                  })()}
                  <button
                    type="button"
                    onClick={() => setStatusFilter('Return / Pickup')}
                    className={`min-h-[44px] h-11 px-3.5 rounded-lg text-xs font-extrabold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer touch-manipulation border ${
                      statusFilter === 'Return / Pickup'
                        ? 'bg-[#D81B60] text-white border-[#AD1457] shadow-xs'
                        : returnActionableCount > 0
                          ? 'bg-rose-50 text-rose-900 border-rose-300 hover:bg-rose-100'
                          : 'bg-[#F7F3EE] text-[#5D4037] border-transparent hover:bg-[#EFE7DF]'
                    }`}
                  >
                    <span>🔄 Return / Pickup ({totalReturnOrdersCount})</span>
                    {returnActionableCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[10px] font-black">
                        {returnActionableCount} New
                      </span>
                    )}
                  </button>
                  {(['All', ...ALL_ORDER_STATUSES] as const).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`min-h-[44px] h-11 px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer touch-manipulation ${
                        statusFilter === st
                          ? 'bg-[#3E2723] text-[#FACC15]'
                          : 'bg-[#F7F3EE] text-[#5D4037] hover:bg-[#EFE7DF]'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>

                {/* Return & Refund 4-Stage Summary Strip when viewing Return / Pickup */}
                {statusFilter === 'Return / Pickup' && (() => {
                  const refundOrders = orders.filter(
                    (o) => o.returnRequest?.requestType === 'refund'
                  );
                  const getStage = (o: StoreOrder): RefundProcessStatus =>
                    o.returnRequest?.refundStatus ||
                    (o.returnRequest?.status === 'Completed'
                      ? 'completed'
                      : o.returnRequest?.status === 'Picked Up'
                        ? 'processing'
                        : o.returnRequest?.status === 'Pickup Scheduled'
                          ? 'approved'
                          : 'pending');
                  const pendingCount = refundOrders.filter(
                    (o) => getStage(o) === 'pending'
                  ).length;
                  const approvedCount = refundOrders.filter(
                    (o) => getStage(o) === 'approved'
                  ).length;
                  const processingCount = refundOrders.filter(
                    (o) => getStage(o) === 'processing'
                  ).length;
                  const completedCount = refundOrders.filter(
                    (o) => getStage(o) === 'completed'
                  ).length;
                  return (
                    <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs sm:text-sm font-extrabold text-emerald-950">
                          💸 0–3 Days Refund Tracker Summary ({refundOrders.length} Refund Requests)
                        </p>
                        <span className="text-[11px] font-bold text-emerald-800">
                          नियम: रिटर्न मंज़ूर होने पर 0–3 दिन में रिफंड
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-extrabold">
                        <div className="p-2.5 rounded-lg bg-white border border-amber-200 text-amber-900">
                          जाँच में / Pending: {pendingCount}
                        </div>
                        <div className="p-2.5 rounded-lg bg-white border border-indigo-200 text-indigo-900">
                          मंज़ूर / Approved: {approvedCount}
                        </div>
                        <div className="p-2.5 rounded-lg bg-white border border-blue-200 text-blue-900">
                          0–3 दिन प्रोसेस / Processing: {processingCount}
                        </div>
                        <div className="p-2.5 rounded-lg bg-white border border-emerald-300 text-emerald-800">
                          रिफंड पूरा / Completed: {completedCount}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {filteredOrders.length === 0 ? (
                  <div className="py-12 text-center rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] text-sm text-[#795548]">
                    No orders found in this status.
                  </div>
                ) : (
                  (() => {
                    const renderAdminOrderCard = (order: StoreOrder) => (
                      <div
                        key={order.orderId}
                        className={`p-4 rounded-xl space-y-3 ${
                          order.returnRequest?.status === 'Return Requested'
                            ? 'border-2 border-rose-400 bg-rose-50/40 shadow-xs'
                            : order.returnRequest?.status === 'Picked Up'
                              ? 'border-2 border-blue-400 bg-blue-50/35 shadow-xs'
                              : order.returnRequest?.status === 'Pickup Scheduled'
                                ? 'border-2 border-indigo-300 bg-indigo-50/25'
                                : 'border border-[#E7DFD6] bg-[#FFFDF9]'
                        }`}
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-display font-bold text-sm sm:text-base text-[#231713] tabular-nums">
                                {order.orderId}
                              </span>
                              <span className="text-xs text-[#795548]">
                                {order.createdAt}
                              </span>
                              {order.deliveryOtp &&
                                order.status !== 'Cancelled' && (
                                  <span className="px-2.5 py-0.5 rounded-lg bg-emerald-600 text-white text-xs font-extrabold tracking-wider font-mono tabular-nums inline-flex items-center gap-1 shadow-2xs">
                                    <KeyRound className="w-3 h-3" />
                                    <span>OTP: {order.deliveryOtp}</span>
                                    {order.deliveryOtpVerified && (
                                      <span className="text-[10px] font-sans bg-white/20 px-1 rounded">
                                        ✓
                                      </span>
                                    )}
                                  </span>
                                )}
                              {order.status === 'Delivered' &&
                                order.paymentMethod === 'COD' && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                                      order.codCashSettled
                                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                        : 'bg-amber-100 text-amber-950 border border-amber-300'
                                    }`}
                                  >
                                    {order.codCashSettled
                                      ? '✅ Cash Settled'
                                      : '💵 Cash Unsettled'}
                                    {order.codCollectedByRiderName
                                      ? ` (${order.codCollectedByRiderName})`
                                      : ''}
                                  </span>
                                )}
                              {order.deliveredByRiderName && (
                                <span className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[10px] font-extrabold text-blue-900">
                                  🛵 Delivered by: {order.deliveredByRiderName}
                                </span>
                              )}
                              {(order.assignedDeliveryBoyName ||
                                order.assignedRiderName) && (
                                <span
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${
                                    order.deliveryStatus === 'Transfer Requested'
                                      ? 'bg-rose-100 border-rose-300 text-rose-900'
                                      : order.deliveryStatus === 'Confirmed'
                                        ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                                        : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                                  }`}
                                >
                                  🛵 डिलीवरी बॉय:{' '}
                                  {order.assignedDeliveryBoyName ||
                                    order.assignedRiderName}
                                  {order.deliveryStatus
                                    ? ` · ${order.deliveryStatus}`
                                    : ''}
                                </span>
                              )}
                              {order.returnRequest?.pickedUpByRiderName && (
                                <span className="px-2 py-0.5 rounded-md bg-purple-50 border border-purple-200 text-[10px] font-extrabold text-purple-900">
                                  📦 Picked up by:{' '}
                                  {order.returnRequest.pickedUpByRiderName}
                                </span>
                              )}
                              {order.status !== 'Cancelled' &&
                                order.policySnapshot && (
                                  <span className="px-2 py-0.5 rounded bg-[#F7F3EE] border border-[#E7DFD6] text-[10px] font-bold text-[#5D4037]">
                                    {order.policySnapshot}
                                  </span>
                                )}
                            </div>
                            <p className="text-xs sm:text-sm font-semibold text-[#3E2723] mt-0.5">
                              {order.customerName} · +91 {order.customerMobile}
                            </p>

                            {order.lastDeliveryAttemptReason &&
                              order.status !== 'Delivered' &&
                              order.status !== 'Cancelled' && (
                                <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-950">
                                  <span className="font-extrabold">
                                    ⚠️ डिलीवरी कोशिश असफल (
                                    {order.deliveryAttemptFailedCount || 1}):
                                  </span>
                                  <span className="font-semibold">
                                    {order.lastDeliveryAttemptReason}
                                  </span>
                                  {order.lastDeliveryAttemptAt && (
                                    <span className="text-[10px] font-bold text-amber-800">
                                      ({order.lastDeliveryAttemptAt})
                                    </span>
                                  )}
                                </div>
                              )}

                            {order.status === 'Cancelled' &&
                              order.cancellationReason && (
                                <div className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-900">
                                  <span className="font-extrabold">
                                    ❌ Cancelled Reason:
                                  </span>
                                  <span className="font-semibold">
                                    {order.cancellationReason}
                                  </span>
                                  {order.cancelledBy && (
                                    <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-red-100 text-red-700">
                                      by {order.cancelledBy}
                                    </span>
                                  )}
                                </div>
                              )}
                          </div>

                          {/* Return / Exchange & Reverse Pickup Approval, WhatsApp Dispatch & Restock Box */}
                          {order.returnRequest && (() => {
                            const rr = order.returnRequest;
                            const riderDigits = normalizeIndianPhone10(
                              storeSettings.deliverySupportNumber || '',
                              ''
                            );
                            const riderWaPhone = riderDigits
                              ? `91${riderDigits}`
                              : '';
                            const fullAddr = [
                              order.address,
                              order.landmark ? `Near ${order.landmark}` : '',
                              order.cityState,
                              order.pincode,
                            ]
                              .filter(Boolean)
                              .join(', ');
                            const mapsLink =
                              typeof order.customerLat === 'number' &&
                              typeof order.customerLng === 'number'
                                ? `https://www.google.com/maps/dir/?api=1&destination=${order.customerLat},${order.customerLng}`
                                : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                                    `${fullAddr}, India`
                                  )}`;
                            const itemsText = order.items
                              .map(
                                (it) =>
                                  `• ${it.quantity}× ${it.title}${it.selectedSize ? ` (${it.selectedSize})` : ''}`
                              )
                              .join('\n');
                            // STRICT PRIVACY: NEVER include rr.pickupOtp in Delivery Boy WhatsApp message!
                            const pickupWaMsg = [
                              `🔙 *${storeSettings.shopName || 'Pankaj Mega Mart'} — REVERSE PICKUP (वापसी पिकअप)*`,
                              `Order ID: *${order.orderId}*`,
                              `प्रकार: ${rr.requestType === 'exchange' ? 'साइज़ / एक्सचेंज (Exchange)' : 'वापसी व रिफंड (Return & Refund)'}`,
                              `कारण: ${rr.reason}`,
                              `ग्राहक: ${order.customerName}`,
                              `मोबाइल: +91 ${String(order.customerMobile || '').replace(/\D/g, '').slice(-10)}`,
                              `पता: ${fullAddr}`,
                              `पिकअप सामान:\n${itemsText}`,
                              `📍 रास्ता (Maps): ${mapsLink}`,
                              `🔍 कृपया सामान का असली टैग व कंडीशन जांचें और ग्राहक से उनका 4-अंकों का पिकअप OTP पूछकर Delivery App में डालें।`,
                            ].join('\n');
                            const pickupWaHref = riderWaPhone
                              ? `https://wa.me/${riderWaPhone}?text=${encodeURIComponent(pickupWaMsg)}`
                              : `https://wa.me/?text=${encodeURIComponent(pickupWaMsg)}`;

                            return (
                              <div className="w-full p-3.5 rounded-xl bg-white border-2 border-rose-300 space-y-3 shadow-2xs">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="px-2.5 py-0.5 rounded-lg bg-rose-600 text-white text-[11px] font-extrabold">
                                      {rr.requestType === 'exchange'
                                        ? '🔄 Size / Variant Exchange'
                                        : '💸 Return & Refund'}
                                    </span>
                                    <span
                                      className={`px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold ${
                                        rr.status === 'Return Requested'
                                          ? 'bg-amber-100 text-amber-950 border border-amber-300'
                                          : rr.status === 'Pickup Scheduled'
                                            ? 'bg-indigo-100 text-indigo-950 border border-indigo-300'
                                            : rr.status === 'Picked Up'
                                              ? 'bg-blue-600 text-white'
                                              : rr.status === 'Completed'
                                                ? 'bg-emerald-600 text-white'
                                                : 'bg-red-100 text-red-800 border border-red-300'
                                      }`}
                                    >
                                      {rr.status}
                                    </span>
                                    {rr.pickupOtp && rr.status !== 'Rejected' && (
                                      <span className="px-2.5 py-0.5 rounded-lg bg-emerald-700 text-white text-xs font-extrabold font-mono tracking-wider tabular-nums inline-flex items-center gap-1">
                                        <KeyRound className="w-3 h-3" />
                                        <span>Pickup OTP: {rr.pickupOtp}</span>
                                        {rr.pickupOtpVerified && (
                                          <span className="text-[10px] font-sans bg-white/20 px-1 rounded">
                                            ✓ Verified
                                          </span>
                                        )}
                                      </span>
                                    )}
                                  </div>
                                  <span className="text-[11px] font-semibold text-slate-500">
                                    {rr.requestedAt}
                                  </span>
                                </div>

                                <div className="flex flex-col sm:flex-row items-start gap-3">
                                  {rr.photoDataUrl && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setZoomedReturnPhotoUrl(rr.photoDataUrl)
                                      }
                                      className="relative group rounded-xl overflow-hidden border-2 border-slate-200 hover:border-rose-400 shrink-0 cursor-pointer"
                                      title="Click to inspect full photo"
                                    >
                                      <img
                                        src={rr.photoDataUrl}
                                        alt="Customer Return Proof"
                                        className="w-24 h-24 object-cover"
                                        loading="lazy"
                                        decoding="async"
                                      />
                                      <span className="absolute bottom-0 inset-x-0 bg-slate-900/75 text-white text-[10px] font-bold py-0.5 text-center">
                                        🔍 बड़ा देखें
                                      </span>
                                    </button>
                                  )}
                                  <div className="min-w-0 flex-1 text-xs space-y-1 text-slate-700">
                                    <p className="font-extrabold text-slate-900">
                                      कारण (Reason): {rr.reason}
                                    </p>
                                    {rr.subReason && (
                                      <p className="font-bold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 inline-block">
                                        सटीक वजह (Sub-reason): {rr.subReason}
                                      </p>
                                    )}
                                    {rr.preferredSize && (
                                      <p className="font-bold text-blue-800">
                                        नया साइज़ चाहिए: {rr.preferredSize}
                                      </p>
                                    )}
                                    {rr.note && (
                                      <p className="text-slate-600">
                                        ग्राहक नोट: {rr.note}
                                      </p>
                                    )}
                                    {rr.pickedUpAt && (
                                      <p className="font-bold text-blue-800">
                                        📦 Picked Up: {rr.pickedUpAt}
                                        {rr.pickupOtpVerified
                                          ? ' (OTP Verified ✓)'
                                          : ''}
                                      </p>
                                    )}
                                    {rr.status === 'Rejected' &&
                                      rr.rejectionReason && (
                                        <p className="font-bold text-red-700">
                                          अस्वीकार कारण: {rr.rejectionReason}
                                        </p>
                                      )}
                                    {rr.status === 'Completed' && (
                                      <p className="font-extrabold text-emerald-700">
                                        ✅ रिफंड / एक्सचेंज पूरा हुआ ({rr.completedAt || order.updatedAt})
                                        {rr.restocked
                                          ? ' · स्टॉक वापस जुड़ गया (+Restocked)'
                                          : ''}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                {/* Gemini Multimodal Live Inspection Report (3 Live Photos + 10-15s Video + Chat Log) */}
                                {rr.liveInspection && (
                                  <div className="p-3 rounded-xl bg-gradient-to-br from-indigo-50 via-purple-50 to-slate-50 border border-indigo-200 space-y-2.5">
                                    {(rr.liveInspection.isWrongItemConfirmed ||
                                      (/गलत|दूसरा|wrong/i.test(rr.reason) &&
                                        rr.liveInspection.productMatchStatus ===
                                          'mismatched')) && (
                                      <div className="p-2.5 rounded-xl bg-emerald-100 border border-emerald-400 text-emerald-950 text-xs font-extrabold space-y-0.5">
                                        <p>
                                          ✅ गलत सामान पुष्टि (Wrong Item Confirmed) — ऑर्डर से अलग सामान आया है।
                                        </p>
                                        <p className="text-[11px] font-bold text-emerald-900">
                                          🚚 पिकअप के समय डिलीवरी पार्टनर भी दोनों फ़ोटो से सामान की फिजिकल जाँच करेगा।
                                        </p>
                                      </div>
                                    )}
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="px-2.5 py-0.5 rounded-full bg-indigo-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1">
                                        <Bot className="w-3.5 h-3.5" />
                                        <span>
                                          {rr.liveInspection.conditionLabelHindi}
                                        </span>
                                      </span>
                                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-extrabold">
                                        <span className="px-2 py-0.5 rounded-full bg-white border border-indigo-200 text-indigo-900">
                                          Score: {rr.liveInspection.confidenceScore}%
                                        </span>
                                        <span
                                          className={`px-2 py-0.5 rounded-full text-white ${
                                            rr.liveInspection.aiRecommendation === 'approve'
                                              ? 'bg-emerald-600'
                                              : rr.liveInspection.aiRecommendation === 'reject'
                                                ? 'bg-red-600'
                                                : 'bg-amber-600'
                                          }`}
                                        >
                                          {rr.liveInspection.aiRecommendation === 'approve'
                                            ? '✅ Approve Recommended'
                                            : rr.liveInspection.aiRecommendation === 'reject'
                                              ? '❌ Reject Recommended'
                                              : '👀 Manual Review'}
                                        </span>
                                        <span className="px-2 py-0.5 rounded-full bg-white border border-slate-200 text-slate-700">
                                          {rr.liveInspection.tagAndPackagingVisible
                                            ? '🏷️ टैग दिखा ✓'
                                            : '⚠️ टैग अस्पष्ट'}
                                        </span>
                                      </div>
                                    </div>

                                    {(rr.liveInspection.orderedProductImageUrl ||
                                      order.items[0]?.image) && (
                                      <div className="grid grid-cols-2 gap-2 p-2 rounded-xl bg-white border border-slate-200">
                                        <div className="flex items-center gap-2 min-w-0">
                                          <img
                                            src={
                                              rr.liveInspection
                                                .orderedProductImageUrl ||
                                              order.items[0]?.image ||
                                              ''
                                            }
                                            alt="Ordered item"
                                            className="w-12 h-12 rounded-lg object-cover border border-slate-300 shrink-0"
                                            loading="lazy"
                                            decoding="async"
                                          />
                                          <div className="min-w-0 text-[11px]">
                                            <p className="font-extrabold text-slate-500 uppercase text-[9px]">
                                              ऑर्डर किया गया सामान
                                            </p>
                                            <p className="font-bold text-slate-900 truncate">
                                              {rr.liveInspection
                                                .orderedItemSummaryHindi ||
                                                order.items[0]?.title ||
                                                'Ordered Item'}
                                            </p>
                                          </div>
                                        </div>
                                        <div className="flex items-center gap-2 min-w-0">
                                          <img
                                            src={rr.liveInspection.fullItemPhotoUrl}
                                            alt="Customer live capture"
                                            className="w-12 h-12 rounded-lg object-cover border border-amber-400 shrink-0"
                                            loading="lazy"
                                            decoding="async"
                                          />
                                          <div className="min-w-0 text-[11px]">
                                            <p className="font-extrabold text-amber-800 uppercase text-[9px]">
                                              ग्राहक की लाइव फ़ोटो
                                            </p>
                                            <p className="font-bold text-slate-900 truncate">
                                              {rr.liveInspection
                                                .visibleItemObservedHindi ||
                                                rr.liveInspection.damageObservedHindi}
                                            </p>
                                          </div>
                                        </div>
                                      </div>
                                    )}

                                    <div className="text-xs text-slate-800 space-y-1.5">
                                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px] font-extrabold">
                                        <span
                                          className={`px-2 py-1 rounded-lg border ${
                                            rr.liveInspection.isWrongItemConfirmed
                                              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                              : rr.liveInspection.productMatchStatus ===
                                                  'mismatched'
                                                ? 'bg-red-100 border-red-300 text-red-900'
                                                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                                          }`}
                                        >
                                          सामान मैच:{' '}
                                          {rr.liveInspection.isWrongItemConfirmed
                                            ? 'गलत सामान पुष्टि ✓'
                                            : rr.liveInspection.productMatchStatus ===
                                                'mismatched'
                                              ? 'गलत ✗'
                                              : 'सही ✓'}
                                        </span>
                                        <span
                                          className={`px-2 py-1 rounded-lg border ${
                                            rr.liveInspection.hasDefectOrDamage
                                              ? 'bg-amber-100 border-amber-300 text-amber-950'
                                              : 'bg-white border-slate-200 text-slate-800'
                                          }`}
                                        >
                                          टूटा-फूटा / कटा-फटा / खराबी:{' '}
                                          {rr.liveInspection.hasDefectOrDamage
                                            ? 'हाँ'
                                            : 'नहीं'}
                                        </span>
                                        <span className="px-2 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-950">
                                          फैसला:{' '}
                                          {rr.liveInspection.aiVerdictOption ||
                                            (rr.liveInspection.aiRecommendation ===
                                            'approve'
                                              ? 'Return Approve'
                                              : rr.liveInspection
                                                    .aiRecommendation === 'reject'
                                                ? 'Reject'
                                                : 'Size-Color Exchange')}
                                        </span>
                                      </div>
                                      <p className="font-bold">
                                        📋 अवलोकन:{' '}
                                        {rr.liveInspection.defectDetailsHindi ||
                                          rr.liveInspection.damageObservedHindi}
                                      </p>
                                      {rr.requestType === 'exchange' &&
                                        (rr.preferredSize ||
                                          rr.liveInspection.selectedNewSize ||
                                          rr.liveInspection.selectedNewColor) && (
                                          <p className="text-[11px] font-extrabold text-blue-900">
                                            🔄 एक्सचेंज विकल्प: पुराना पीस (
                                            {[
                                              order.items[0]?.selectedSize,
                                              order.items[0]?.selectedColor,
                                            ]
                                              .filter(Boolean)
                                              .join(' · ') || 'Original'}
                                            ) → नया पीस (
                                            {[
                                              rr.liveInspection.selectedNewSize,
                                              rr.liveInspection.selectedNewColor,
                                            ]
                                              .filter(Boolean)
                                              .join(' · ') || rr.preferredSize}
                                            )
                                          </p>
                                        )}
                                      <p className="text-[11px] font-semibold text-indigo-900">
                                        📋 सारांश: {rr.liveInspection.adminSummaryHindi}
                                      </p>
                                    </div>

                                    {/* All 3 Live-Only Camera Photos */}
                                    <div className="grid grid-cols-3 gap-2">
                                      {[
                                        {
                                          label: '1. पूरा सामान',
                                          url: rr.liveInspection.fullItemPhotoUrl,
                                        },
                                        {
                                          label: '2. खराबी पास से',
                                          url: rr.liveInspection.defectCloseUpPhotoUrl,
                                        },
                                        {
                                          label: '3. टैग / पैकिंग',
                                          url: rr.liveInspection.tagPackagingPhotoUrl,
                                        },
                                      ]
                                        .filter((item) => Boolean(item.url))
                                        .map((item) => (
                                          <button
                                            key={item.label}
                                            type="button"
                                            onClick={() =>
                                              setZoomedReturnPhotoUrl(item.url)
                                            }
                                            className="rounded-lg overflow-hidden border border-indigo-200 bg-white text-left cursor-pointer group"
                                          >
                                            <img
                                              src={item.url}
                                              alt={item.label}
                                              className="w-full h-20 object-cover"
                                              loading="lazy"
                                              decoding="async"
                                            />
                                            <span className="block text-[10px] font-extrabold text-indigo-950 text-center py-0.5 bg-indigo-50 group-hover:bg-indigo-100">
                                              🔍 {item.label}
                                            </span>
                                          </button>
                                        ))}
                                    </div>

                                    {/* 10-15s Live Customer Video */}
                                    {rr.liveInspection.liveVideoDataUrl && (
                                      <div className="rounded-xl overflow-hidden border border-indigo-200 bg-black">
                                        <video
                                          src={rr.liveInspection.liveVideoDataUrl}
                                          controls
                                          playsInline
                                          className="w-full max-h-52 object-contain"
                                        />
                                      </div>
                                    )}

                                    {/* AI + Customer Conversation Log */}
                                    {rr.liveInspection.chatLog.length > 0 && (
                                      <details className="rounded-lg bg-white border border-indigo-200 p-2 text-[11px]">
                                        <summary className="font-extrabold text-indigo-950 cursor-pointer">
                                          💬 सिस्टम व ग्राहक बातचीत लॉग देखें ({rr.liveInspection.chatLog.length} संदेश)
                                        </summary>
                                        <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto">
                                          {rr.liveInspection.chatLog.map((msg, idx) => (
                                            <p
                                              key={idx}
                                              className={
                                                msg.role === 'customer'
                                                  ? 'text-rose-800 font-semibold'
                                                  : 'text-slate-700'
                                              }
                                            >
                                              <strong>
                                                {msg.role === 'customer'
                                                  ? 'ग्राहक: '
                                                  : 'सिस्टम: '}
                                              </strong>
                                              {msg.text}
                                            </p>
                                          ))}
                                        </div>
                                      </details>
                                    )}
                                  </div>
                                )}

                                {/* Admin Action Controls per Return Lifecycle Stage */}
                                {rr.status === 'Return Requested' && (
                                  <div className="space-y-2 pt-1 border-t border-rose-100">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onApproveReturnPickup?.(order.orderId);
                                          setRejectingReturnOrderId(null);
                                        }}
                                        className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
                                      >
                                        <span>
                                          ✅ Approve Pickup (पिकअप मंज़ूर करें)
                                        </span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (
                                            rejectingReturnOrderId ===
                                            order.orderId
                                          ) {
                                            setRejectingReturnOrderId(null);
                                          } else {
                                            setRejectingReturnOrderId(
                                              order.orderId
                                            );
                                            setReturnRejectReasonDraft('');
                                          }
                                        }}
                                        className="min-h-[44px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
                                      >
                                        <span>
                                          ❌ Reject Request (अस्वीकार करें)
                                        </span>
                                      </button>
                                    </div>

                                    {rejectingReturnOrderId ===
                                      order.orderId && (
                                      <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                        <input
                                          type="text"
                                          value={returnRejectReasonDraft}
                                          onChange={(e) =>
                                            setReturnRejectReasonDraft(
                                              e.target.value
                                            )
                                          }
                                          placeholder="वैकल्पिक कारण लिखें (e.g. टैग टूटा हुआ है / इस्तेमाल किया हुआ सामान)"
                                          className="flex-1 h-10 px-3 rounded-lg bg-white border border-red-300 text-xs font-semibold text-slate-900"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => {
                                            onRejectReturnRequest?.(
                                              order.orderId,
                                              returnRejectReasonDraft.trim()
                                            );
                                            setRejectingReturnOrderId(null);
                                            setReturnRejectReasonDraft('');
                                          }}
                                          className="min-h-[40px] px-3.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-extrabold cursor-pointer touch-manipulation"
                                        >
                                          Confirm Reject
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                )}

                                {rr.status === 'Pickup Scheduled' && (
                                  <div className="pt-1 border-t border-indigo-100 flex flex-wrap items-center gap-2">
                                    <a
                                      href={pickupWaHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
                                    >
                                      <span>
                                        📲 डिलीवरी बॉय को पिकअप भेजें (Send Pickup on WhatsApp)
                                      </span>
                                    </a>
                                    <span className="text-[11px] font-semibold text-indigo-800">
                                      Delivery Boy के &ldquo;वापसी पिकअप&rdquo; टैब में भी लाइव दिख रहा है (OTP सुरक्षित)
                                    </span>
                                  </div>
                                )}

                                {/* Return Pickup Delivery Boy Assignment (Dual-Rider A → B Tracking) */}
                                {rr.status !== 'Rejected' &&
                                  rr.status !== 'Completed' && (() => {
                                    const origDeliveryRiderId =
                                      rr.deliveryRiderId ||
                                      order.deliveredByRiderId ||
                                      order.assignedRiderId;
                                    const origDeliveryRiderName =
                                      rr.deliveryRiderName ||
                                      order.deliveredByRiderName ||
                                      order.assignedRiderName;
                                    const assignedPickupId =
                                      rr.pickupRiderId ||
                                      rr.assignedDeliveryBoyId;
                                    const assignedPickupName =
                                      rr.pickupRiderName ||
                                      rr.assignedDeliveryBoyName;
                                    const activeBoys = deliveryBoysList.filter(
                                      (r) => {
                                        const p = getRiderDispatchProfile(
                                          r.id,
                                          storeSettings.riderDispatchProfiles,
                                          r.active
                                        );
                                        return (
                                          r.active &&
                                          p.dutyStatus === 'online' &&
                                          p.allowNewOrders
                                        );
                                      }
                                    );
                                    const currentPickupRiderId =
                                      returnRiderDraftByOrder[order.orderId] ??
                                      assignedPickupId ??
                                      activeBoys[0]?.id ??
                                      '';
                                    const selectedBoy = deliveryBoysList.find(
                                      (r) => r.id === currentPickupRiderId
                                    );
                                    const hasDefectClaim =
                                      typeof rr.defectClaimLogged === 'boolean'
                                        ? rr.defectClaimLogged
                                        : isDefectClaimReason(
                                            rr.reason,
                                            rr.subReason
                                          );
                                    const fbKey = `ret:${order.orderId}`;
                                    const fbMsg = dispatchFeedbackByOrder[fbKey];
                                    return (
                                      <div className="p-3 rounded-xl bg-indigo-50/80 border border-indigo-200 space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <p className="text-xs font-extrabold text-indigo-950">
                                            🛵 वापसी पिकअप राइडर असाइन / ट्रांसफर (A → B)
                                          </p>
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            {hasDefectClaim && (
                                              <span className="px-2 py-0.5 rounded-md bg-rose-100 border border-rose-300 text-rose-900 text-[10px] font-extrabold">
                                                ⚠️ दोष दावा लॉग्ड
                                              </span>
                                            )}
                                            {assignedPickupName && (
                                              <span
                                                className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${
                                                  rr.deliveryStatus ===
                                                  'Transfer Requested'
                                                    ? 'bg-rose-100 border-rose-300 text-rose-900'
                                                    : rr.deliveryStatus ===
                                                        'Confirmed'
                                                      ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                                                      : rr.deliveryStatus ===
                                                          'Picked Up'
                                                        ? 'bg-blue-100 border-blue-300 text-blue-900'
                                                        : 'bg-white border-indigo-200 text-indigo-900'
                                                }`}
                                              >
                                                पिकअप: {assignedPickupName} ·{' '}
                                                {rr.deliveryStatus || 'Assigned'}
                                              </span>
                                            )}
                                          </div>
                                        </div>

                                        {/* Dual-Rider Responsibility & Drop Audit */}
                                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-indigo-950/90 bg-white/80 border border-indigo-100 rounded-lg px-2.5 py-1.5">
                                          <span>
                                            डिलीवरी (Rider A):{' '}
                                            <strong className="font-extrabold">
                                              {origDeliveryRiderName || '—'}
                                            </strong>
                                          </span>
                                          <span className="text-indigo-300">|</span>
                                          <span>
                                            पिकअप (Rider B):{' '}
                                            <strong className="font-extrabold">
                                              {assignedPickupName || 'अभी तय नहीं'}
                                            </strong>
                                          </span>
                                          {rr.dropDestination && (
                                            <>
                                              <span className="text-indigo-300">|</span>
                                              <span className="truncate max-w-xs">
                                                ड्रॉप: {rr.dropDestination}
                                              </span>
                                            </>
                                          )}
                                          {rr.transferHistory &&
                                            rr.transferHistory.length > 0 && (
                                              <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-950 text-[10px] font-extrabold">
                                                🔁 {rr.transferHistory.length} बार ट्रांसफर
                                              </span>
                                            )}
                                        </div>

                                        {rr.deliveryStatus ===
                                          'Transfer Requested' &&
                                          rr.deliveryTransferNote && (
                                            <p className="text-[11px] font-extrabold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                                              🔁 ट्रांसफर अनुरोध: {rr.deliveryTransferNote}
                                            </p>
                                          )}

                                        {fbMsg && (
                                          <p className="text-[11px] font-extrabold text-indigo-900 bg-white border border-indigo-200 rounded-lg px-2.5 py-1">
                                            {fbMsg}
                                          </p>
                                        )}

                                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                          <select
                                            value={currentPickupRiderId}
                                            onChange={(e) =>
                                              setReturnRiderDraftByOrder(
                                                (prev) => ({
                                                  ...prev,
                                                  [order.orderId]:
                                                    e.target.value,
                                                })
                                              )
                                            }
                                            aria-label="डिलीवरी बॉय चुनें (Assign Return Pickup)"
                                            className="flex-1 min-h-[42px] px-3 rounded-lg bg-white border border-indigo-300 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                                          >
                                            <option value="">
                                              डिलीवरी बॉय चुनें (Assign Delivery Boy)
                                            </option>
                                            {deliveryBoysList.map((boy) => {
                                              const prof = getRiderDispatchProfile(
                                                boy.id,
                                                storeSettings.riderDispatchProfiles,
                                                boy.active
                                              );
                                              const load = computeRiderLoadStats(
                                                boy.id,
                                                boy.name,
                                                orders
                                              );
                                              const tag = !boy.active
                                                ? ' — बंद'
                                                : prof.dutyStatus === 'blocked'
                                                  ? ' — ब्लॉक'
                                                  : prof.dutyStatus === 'offline'
                                                    ? ' — ऑफ़लाइन'
                                                    : !prof.allowNewOrders
                                                      ? ' — ऑर्डर बंद'
                                                      : load.totalActiveLoad >=
                                                          prof.maxActiveLoad
                                                        ? ` — ओवर-लोड (${load.totalActiveLoad}/${prof.maxActiveLoad})`
                                                        : ` · लोड ${load.totalActiveLoad}/${prof.maxActiveLoad}`;
                                              return (
                                                <option
                                                  key={boy.id}
                                                  value={boy.id}
                                                  disabled={
                                                    !boy.active ||
                                                    prof.dutyStatus === 'blocked'
                                                  }
                                                >
                                                  {boy.name} ({boy.mobileMasked}){tag}
                                                </option>
                                              );
                                            })}
                                          </select>
                                          <button
                                            type="button"
                                            disabled={!selectedBoy}
                                            onClick={() => {
                                              if (!selectedBoy) return;
                                              onAssignReturnPickupRider?.(
                                                order.orderId,
                                                selectedBoy.id,
                                                selectedBoy.name
                                              );
                                              setDispatchFeedbackByOrder(
                                                (prev) => ({
                                                  ...prev,
                                                  [fbKey]: `✅ पिकअप ${selectedBoy.name} को असाइन हुआ`,
                                                })
                                              );
                                            }}
                                            className="min-h-[42px] px-3.5 rounded-lg bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer touch-manipulation shrink-0"
                                          >
                                            असाइन करें
                                          </button>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-2">
                                          <button
                                            type="button"
                                            onClick={() => {
                                              const res = selectBestEligibleRider({
                                                kind: 'return',
                                                order,
                                                riders: deliveryBoysList,
                                                profiles:
                                                  storeSettings.riderDispatchProfiles,
                                                orders,
                                                originalDeliveryRiderId:
                                                  origDeliveryRiderId,
                                              });
                                              if (res.rider) {
                                                onAssignReturnPickupRider?.(
                                                  order.orderId,
                                                  res.rider.id,
                                                  res.rider.name,
                                                  res.reasonHindi
                                                );
                                                setReturnRiderDraftByOrder(
                                                  (prev) => ({
                                                    ...prev,
                                                    [order.orderId]: res.rider!.id,
                                                  })
                                                );
                                                setDispatchFeedbackByOrder(
                                                  (prev) => ({
                                                    ...prev,
                                                    [fbKey]: `⚡ ${res.reasonHindi}`,
                                                  })
                                                );
                                              } else {
                                                setDispatchFeedbackByOrder(
                                                  (prev) => ({
                                                    ...prev,
                                                    [fbKey]: `⚠️ ${res.reasonHindi}`,
                                                  })
                                                );
                                              }
                                            }}
                                            className="min-h-[36px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold cursor-pointer touch-manipulation"
                                          >
                                            ⚡ ऑटो-असाइन
                                          </button>
                                          {assignedPickupId && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                const res =
                                                  selectBestEligibleRider({
                                                    kind: 'return',
                                                    order,
                                                    riders: deliveryBoysList,
                                                    profiles:
                                                      storeSettings.riderDispatchProfiles,
                                                    orders,
                                                    excludeRiderIds: [
                                                      assignedPickupId,
                                                    ],
                                                    originalDeliveryRiderId:
                                                      origDeliveryRiderId,
                                                  });
                                                if (res.rider) {
                                                  onAssignReturnPickupRider?.(
                                                    order.orderId,
                                                    res.rider.id,
                                                    res.rider.name,
                                                    `Admin Transfer (A → B): ${assignedPickupName || 'Rider A'} → ${res.rider.name}`
                                                  );
                                                  setReturnRiderDraftByOrder(
                                                    (prev) => ({
                                                      ...prev,
                                                      [order.orderId]:
                                                        res.rider!.id,
                                                    })
                                                  );
                                                  setDispatchFeedbackByOrder(
                                                    (prev) => ({
                                                      ...prev,
                                                      [fbKey]: `🔁 ${assignedPickupName || 'Rider A'} → ${res.rider!.name} को ट्रांसफर किया गया`,
                                                    })
                                                  );
                                                } else {
                                                  setDispatchFeedbackByOrder(
                                                    (prev) => ({
                                                      ...prev,
                                                      [fbKey]: `⚠️ दूसरा योग्य राइडर उपलब्ध नहीं है (${res.excludedCount} छोड़े गए)`,
                                                    })
                                                  );
                                                }
                                              }}
                                              className="min-h-[36px] px-3 rounded-lg bg-amber-500 hover:bg-amber-600 text-white text-[11px] font-extrabold cursor-pointer touch-manipulation"
                                            >
                                              🔁 ट्रांसफर (A → B)
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })()}

                                {rr.status === 'Picked Up' && (
                                  <div className="pt-2 border-t border-blue-200 space-y-2">
                                    <div className="flex flex-wrap items-center gap-2 text-xs">
                                      <label className="font-extrabold text-slate-800">
                                        स्टॉक रूटिंग:
                                      </label>
                                      <select
                                        value={
                                          returnRoutingByOrder[order.orderId] ||
                                          'restock'
                                        }
                                        onChange={(e) =>
                                          setReturnRoutingByOrder((prev) => ({
                                            ...prev,
                                            [order.orderId]: e.target.value as
                                              | 'restock'
                                              | 'damaged_scrap',
                                          }))
                                        }
                                        className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-900"
                                      >
                                        <option value="restock">
                                          ✅ Restock (बिक्री स्टॉक में जोड़ें)
                                        </option>
                                        <option value="damaged_scrap">
                                          🗑️ Damaged / Scrap (खराब लेजर में रखें)
                                        </option>
                                      </select>
                                      <input
                                        type="text"
                                        value={
                                          returnSellerNoteByOrder[order.orderId] || ''
                                        }
                                        onChange={(e) =>
                                          setReturnSellerNoteByOrder((prev) => ({
                                            ...prev,
                                            [order.orderId]: e.target.value,
                                          }))
                                        }
                                        placeholder="सेलर के लिए निर्देश नोट (optional)..."
                                        className="flex-1 min-w-[180px] h-9 px-2.5 rounded-lg border border-slate-300 bg-white text-xs"
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const routing =
                                          returnRoutingByOrder[order.orderId] ||
                                          'restock';
                                        const sellerNote =
                                          returnSellerNoteByOrder[
                                            order.orderId
                                          ]?.trim();
                                        onCompleteReturnAndRestock?.(
                                          order.orderId,
                                          {
                                            stockRouting: routing,
                                            adminSellerNote: sellerNote || undefined,
                                            reverseShippingFee:
                                              storeSettings.commissionConfig
                                                ?.reverseShippingFee ?? 40,
                                          }
                                        );
                                      }}
                                      className="min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:opacity-95 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 shadow-sm cursor-pointer touch-manipulation"
                                    >
                                      <span>
                                        {(returnRoutingByOrder[order.orderId] ||
                                          'restock') === 'damaged_scrap'
                                          ? '🗑️ खराब/स्क्रैप दर्ज कर रिफंड पूरा करें'
                                          : '💰 रिफंड / एक्सचेंज पूरा करें व स्टॉक जोड़ें'}
                                      </span>
                                    </button>
                                  </div>
                                )}

                                {/* Admin 4-Stage 0–3 Days Refund Tracker & 1-Tap Mark Refund Paid */}
                                {rr.requestType === 'refund' &&
                                  rr.status !== 'Rejected' && (() => {
                                    const currentRefundStage: RefundProcessStatus =
                                      rr.refundStatus ||
                                      (rr.status === 'Completed'
                                        ? 'completed'
                                        : rr.status === 'Picked Up'
                                          ? 'processing'
                                          : rr.status === 'Pickup Scheduled'
                                            ? 'approved'
                                            : 'pending');
                                    const stageDefs: {
                                      key: RefundProcessStatus;
                                      label: string;
                                    }[] = [
                                      {
                                        key: 'pending',
                                        label: 'जाँच में / Pending',
                                      },
                                      {
                                        key: 'approved',
                                        label: 'मंज़ूर / Approved',
                                      },
                                      {
                                        key: 'processing',
                                        label:
                                          '0–3 दिन में प्रोसेस हो रहा है / Processing',
                                      },
                                      {
                                        key: 'completed',
                                        label: 'रिफंड पूरा हुआ / Completed',
                                      },
                                    ];
                                    return (
                                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <div className="text-xs font-extrabold text-emerald-950">
                                            💳 0–3 Days Refund Tracker · राशि:{' '}
                                            {formatINR(getOrderTotalRefundAmount(order))}
                                          </div>
                                          <div className="text-[11px] font-bold text-emerald-900">
                                            माध्यम:{' '}
                                            {rr.refundDestination === 'wallet'
                                              ? '⚡ ऐप वॉलेट में तुरंत रिफंड (Instant Wallet)'
                                              : `🏦 सीधे बैंक / UPI खाते में${
                                                  rr.refundUpiOrBankDetails
                                                    ? ` (${rr.refundUpiOrBankDetails})`
                                                    : ''
                                                }`}
                                          </div>
                                        </div>
                                        {rr.refundDestination === 'wallet' &&
                                          rr.walletCreditedAt && (
                                            <p className="text-[11px] font-extrabold text-emerald-900 bg-white px-2.5 py-1.5 rounded-lg border border-emerald-300">
                                              👛 वॉलेट में {formatINR(rr.walletCreditAmount || getOrderTotalRefundAmount(order))} ऑटो-क्रेडिट हो चुका है ({rr.walletCreditedAt})
                                            </p>
                                          )}

                                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                                          {stageDefs.map((st) => {
                                            const active =
                                              currentRefundStage === st.key;
                                            return (
                                              <button
                                                key={st.key}
                                                type="button"
                                                onClick={() =>
                                                  onUpdateReturnRefundStatus?.(
                                                    order.orderId,
                                                    st.key
                                                  )
                                                }
                                                className={`min-h-[40px] px-2.5 py-1.5 rounded-lg border text-[11px] font-extrabold text-left cursor-pointer touch-manipulation transition-colors ${
                                                  active
                                                    ? 'bg-emerald-700 border-emerald-800 text-white shadow-xs'
                                                    : 'bg-white border-emerald-200 text-slate-700 hover:bg-emerald-100/60'
                                                }`}
                                              >
                                                {active ? '✓ ' : ''}
                                                {st.label}
                                              </button>
                                            );
                                          })}
                                        </div>

                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                                          {currentRefundStage === 'completed' ? (
                                            <span className="text-xs font-extrabold text-emerald-800">
                                              ✅ रिफंड भुगतान पूरा हो चुका है (
                                              {rr.refundPaidAt ||
                                                rr.completedAt ||
                                                order.updatedAt}
                                              )
                                            </span>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                onUpdateReturnRefundStatus?.(
                                                  order.orderId,
                                                  'completed'
                                                )
                                              }
                                              className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
                                            >
                                              <span>
                                                💳 रिफंड भुगतान पूरा मार्क करें (Mark Refund Paid)
                                              </span>
                                            </button>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })()}
                              </div>
                            );
                          })()}

                          <div className="flex flex-wrap items-center gap-2">
                            {(() => {
                              const custDigits = String(
                                order.customerMobile || ''
                              ).replace(/\D/g, '');
                              const waPhone =
                                custDigits.length === 10
                                  ? `91${custDigits}`
                                  : custDigits;
                              const statusMsg = `नमस्ते ${order.customerName} जी, Pankaj Mega Mart से आपका ऑर्डर ${order.orderId} (कुल ${formatINR(order.grandTotal)}) अभी "${order.status}" स्थिति में है।${order.trackingLocationNote ? ` नोट: ${order.trackingLocationNote}` : ''} धन्यवाद!`;
                              const waHref = `https://wa.me/${waPhone}?text=${encodeURIComponent(statusMsg)}`;
                              const mailHref = `mailto:?subject=${encodeURIComponent(`Pankaj Mega Mart Order Update: ${order.orderId} (${order.status})`)}&body=${encodeURIComponent(statusMsg)}`;
                              const directCallHref = `tel:+91${
                                custDigits.length >= 10
                                  ? custDigits.slice(-10)
                                  : custDigits
                              }`;
                              return (
                                <>
                                  <a
                                    href={directCallHref}
                                    className="min-h-[44px] h-11 px-3.5 rounded-lg bg-gradient-to-r from-[#059669] to-[#0D9488] hover:opacity-95 active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs touch-manipulation"
                                  >
                                    <PhoneCall className="w-4 h-4 shrink-0" />
                                    <span>📞 ग्राहक को कॉल करें</span>
                                  </a>
                                  <button
                                    type="button"
                                    onClick={() => setActiveCallOrder(order)}
                                    title="जो ग्राहक अभी स्टोर पर ऑनलाइन हैं उन्हें In-App Call करें"
                                    className="min-h-[40px] h-10 px-2.5 rounded-lg bg-white border border-[#D6C9BC] hover:bg-[#FAF6F1] text-[#5D4037] text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                                  >
                                    <span>💬 In-App Call</span>
                                  </button>
                                  <a
                                    href={waHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="min-h-[44px] h-11 px-3 rounded-lg bg-[#16A34A] hover:bg-[#15803D] active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
                                  >
                                    <MessageCircle className="w-4 h-4 shrink-0" />
                                    <span>WhatsApp</span>
                                  </a>
                                  <a
                                    href={mailHref}
                                    className="min-h-[44px] h-11 px-3 rounded-lg bg-slate-800 hover:bg-slate-900 active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
                                  >
                                    <Mail className="w-4 h-4 text-[#FFE500] shrink-0" />
                                    <span>Email</span>
                                  </a>
                                </>
                              );
                            })()}
                            <button
                              type="button"
                              onClick={() => onViewInvoice(order)}
                              className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#F43397] hover:bg-[#D91B7E] active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer touch-manipulation"
                            >
                              <FileText className="w-4 h-4 text-[#FFE500]" />
                              <span>📄 View Bill / बिल देखें</span>
                            </button>
                            {order.status === 'Delivered' &&
                              !order.returnRequest &&
                              onRequestLiveInspection &&
                              (() => {
                                const custDigits = String(
                                  order.customerMobile || ''
                                ).replace(/\D/g, '');
                                const waPhone =
                                  custDigits.length === 10
                                    ? `91${custDigits}`
                                    : custDigits;
                                const inspectUrl =
                                  typeof window !== 'undefined'
                                    ? `${window.location.origin}/?inspectOrder=${encodeURIComponent(order.orderId)}`
                                    : `/?inspectOrder=${encodeURIComponent(order.orderId)}`;
                                const inviteMsg = `नमस्ते ${order.customerName} जी, ${storeSettings.shopName || 'Pankaj Mega Mart'} से ऑर्डर *${order.orderId}* के रिटर्न/एक्सचेंज हेतु कृपया इस लिंक से लाइव कैमरा व टॉर्च के ज़रिए सामान दिखाएं: ${inspectUrl}`;
                                const waInviteHref = `https://wa.me/${waPhone}?text=${encodeURIComponent(inviteMsg)}`;
                                const isPendingInvite =
                                  order.liveInspectionInvite?.status === 'pending';
                                return (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onRequestLiveInspection(
                                          order.orderId,
                                          'लाइव कैमरा व टॉर्च से पूरा सामान, खराबी व टैग दिखाएं'
                                        )
                                      }
                                      className={`min-h-[44px] h-11 px-3.5 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation ${
                                        isPendingInvite
                                          ? 'bg-indigo-100 border border-indigo-300 text-indigo-900'
                                          : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                                      }`}
                                    >
                                      <Video className="w-4 h-4 shrink-0" />
                                      <span>
                                        {isPendingInvite
                                          ? '📹 लाइव जाँच अनुरोध भेजा गया (Resend)'
                                          : '📹 लाइव एक्सचेंज जाँच भेजें'}
                                      </span>
                                    </button>
                                    {isPendingInvite && (
                                      <a
                                        href={waInviteHref}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="min-h-[44px] h-11 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
                                      >
                                        <MessageCircle className="w-4 h-4 shrink-0" />
                                        <span>WhatsApp लिंक भेजें</span>
                                      </a>
                                    )}
                                  </>
                                );
                              })()}
                            <button
                              type="button"
                              onClick={() => onDeleteOrder(order.orderId)}
                              aria-label={`Delete order ${order.orderId}`}
                              title="Delete test order"
                              className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 active:scale-[0.98] flex items-center justify-center cursor-pointer touch-manipulation"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {/* Bold Order Origin / Location Box at Top of Order Card */}
                        {(() => {
                          const hasCoords =
                            typeof order.customerLat === 'number' &&
                            typeof order.customerLng === 'number';
                          const fullAddressQuery = `${order.address}${
                            order.landmark ? `, ${order.landmark}` : ''
                          }, ${order.cityState} ${order.pincode}`;
                          const directionsUrl = hasCoords
                            ? `https://www.google.com/maps/dir/?api=1&destination=${order.customerLat},${order.customerLng}`
                            : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                                fullAddressQuery
                              )}`;
                          const areaValue =
                            order.landmark?.trim() ||
                            order.orderLocationLabel?.split(',')[0]?.trim() ||
                            order.cityState ||
                            'Not specified';

                          return (
                            <div className="rounded-xl bg-emerald-50/90 border-2 border-emerald-400/75 p-3 space-y-2 shadow-2xs">
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 border-b border-emerald-200">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs sm:text-sm font-extrabold text-emerald-950 tracking-tight">
                                    📍 Order Origin / Location
                                  </span>
                                  {hasCoords && (
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold uppercase tracking-wide">
                                      GPS Captured
                                    </span>
                                  )}
                                </div>

                                <a
                                  href={directionsUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#2874F0] hover:bg-[#1D5FD4] active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition-colors whitespace-nowrap cursor-pointer touch-manipulation"
                                >
                                  <Navigation className="w-3.5 h-3.5 text-[#FFE500] shrink-0" />
                                  <span>Open Directions</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                                <p className="text-emerald-950">
                                  <span className="font-bold text-emerald-800">
                                    Mohalla / Street:
                                  </span>{' '}
                                  <strong className="font-extrabold">
                                    {order.address || '—'}
                                  </strong>
                                </p>
                                <p className="text-emerald-950">
                                  <span className="font-bold text-emerald-800">
                                    Area / Landmark:
                                  </span>{' '}
                                  <strong className="font-extrabold">
                                    {areaValue}
                                  </strong>
                                </p>
                                <p className="text-emerald-950">
                                  <span className="font-bold text-emerald-800">
                                    City:
                                  </span>{' '}
                                  <strong className="font-extrabold">
                                    {order.cityState || '—'}
                                  </strong>
                                </p>
                                <p className="text-emerald-950 tabular-nums">
                                  <span className="font-bold text-emerald-800">
                                    Pincode:
                                  </span>{' '}
                                  <strong className="font-extrabold">
                                    {order.pincode || '—'}
                                  </strong>
                                </p>
                              </div>

                              {hasCoords && (
                                <div className="pt-1 flex flex-wrap items-center gap-2 text-[11px]">
                                  <span className="font-bold text-emerald-800">
                                    GPS Coordinates:
                                  </span>
                                  <span className="font-mono font-extrabold tabular-nums px-2 py-0.5 rounded bg-white border border-emerald-300 text-emerald-950">
                                    {order.customerLat!.toFixed(5)},{' '}
                                    {order.customerLng!.toFixed(5)}
                                  </span>
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* Highlighted Ordered Product Photo & Details Box (Immediately below Customer Name & Address) */}
                        <div className="rounded-xl bg-[#F8FAFC] border-2 border-[#2874F0]/25 p-3 space-y-2.5 shadow-2xs">
                          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                            <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#1E3A8A] uppercase tracking-wide">
                              <ShoppingBag className="w-3.5 h-3.5 text-[#2874F0]" />
                              <span>
                                Ordered{' '}
                                {order.items.length === 1 ? 'Item' : 'Items'} (
                                {order.items.reduce(
                                  (sum, it) => sum + (it.quantity || 1),
                                  0
                                )}
                                )
                              </span>
                            </span>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="px-2 py-0.5 rounded-md bg-blue-100 text-[#1E3A8A] text-[11px] font-extrabold">
                                {order.paymentMethod === 'COD'
                                  ? 'Cash on Delivery'
                                  : 'Online / UPI'}
                                {order.utrNumber
                                  ? ` · UTR: ${order.utrNumber}`
                                  : ''}
                              </span>
                              <span className="text-sm sm:text-base font-extrabold text-[#0F172A] tabular-nums">
                                Total: {formatINR(order.grandTotal)}
                              </span>
                            </div>
                          </div>

                          <div className="space-y-2">
                            {order.items.map((item, idx) => {
                              const matchedProduct = products.find(
                                (p) =>
                                  p.id === item.productId ||
                                  p.title.trim().toLowerCase() ===
                                    item.title.trim().toLowerCase()
                              );
                              const colorMatch = matchedProduct?.colors?.find(
                                (c) =>
                                  c.name.trim().toLowerCase() ===
                                  (item.selectedColor || '')
                                    .trim()
                                    .toLowerCase()
                              );
                              const thumbUrl =
                                (item.image && item.image.trim()) ||
                                colorMatch?.photos?.[0]?.url ||
                                colorMatch?.image ||
                                matchedProduct?.colors?.[0]?.photos?.[0]?.url ||
                                matchedProduct?.colors?.[0]?.image ||
                                matchedProduct?.image ||
                                matchedProduct?.images?.[0];

                              return (
                                <div
                                  key={item.id || `${order.orderId}-item-${idx}`}
                                  className="flex items-center gap-3 p-2 rounded-lg bg-white border border-slate-200/90"
                                >
                                  <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 shrink-0 flex items-center justify-center">
                                    {thumbUrl ? (
                                      <img
                                        src={thumbUrl}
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
                                      <Package className="w-6 h-6 text-slate-400" />
                                    )}
                                  </div>

                                  <div className="min-w-0 flex-1 space-y-1">
                                    <p className="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug">
                                      {item.title}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                                      <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                        Size: {item.selectedSize || 'Standard'}
                                      </span>
                                      {item.selectedColor && (
                                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200">
                                          Variant: {item.selectedColor}
                                        </span>
                                      )}
                                      <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200 tabular-nums">
                                        Qty: {item.quantity}
                                      </span>
                                      {item.sellerShopName && (
                                        <span className="px-2 py-0.5 rounded bg-teal-50 text-teal-900 border border-teal-200">
                                          🏪 {item.sellerShopName}
                                        </span>
                                      )}
                                      {item.sellerId &&
                                        order.sellerPickupReady?.[item.sellerId]
                                          ?.ready && (
                                          <span className="px-2 py-0.5 rounded bg-emerald-600 text-white">
                                            📦 पैक तैयार (Packed)
                                          </span>
                                        )}
                                    </div>
                                  </div>

                                  <div className="text-right shrink-0 tabular-nums">
                                    <p className="text-sm sm:text-base font-extrabold text-[#1D4ED8]">
                                      {formatINR(item.lineTotal)}
                                    </p>
                                    {item.quantity > 1 && (
                                      <p className="text-[10px] font-semibold text-slate-500">
                                        {item.quantity} ×{' '}
                                        {formatINR(item.unitPrice)}
                                      </p>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>

                        {/* Feature 41: One-Tap Live Order Stage Updater */}
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[11px] font-bold text-[#795548] mr-1">
                            Live Stage:
                          </span>
                          {QUICK_ORDER_STATUSES.map((st) => {
                            const active = order.status === st;
                            return (
                              <button
                                key={st}
                                type="button"
                                onClick={() =>
                                  onUpdateOrderStatus(order.orderId, st)
                                }
                                className={`min-h-[44px] h-11 px-3.5 rounded-lg text-xs font-bold border transition-colors active:scale-[0.98] cursor-pointer touch-manipulation ${
                                  active
                                    ? st === 'Cancelled'
                                      ? 'bg-red-700 text-white border-red-700'
                                      : st === 'Delivered'
                                        ? 'bg-[#15803D] text-white border-[#15803D]'
                                        : 'bg-[#3E2723] text-[#FACC15] border-[#3E2723]'
                                    : 'bg-[#F7F3EE] text-[#5D4037] border-[#E7DFD6] hover:border-[#3E2723]'
                                }`}
                              >
                                {st === 'Order Placed' ? 'Order Confirmed' : st}
                              </button>
                            );
                          })}
                        </div>

                        {/* Per-Order Delivery Boy Assign / Reassign & Auto-Dispatch */}
                        {order.status !== 'Cancelled' && (() => {
                          const activeBoys = deliveryBoysList.filter((r) => {
                            const p = getRiderDispatchProfile(
                              r.id,
                              storeSettings.riderDispatchProfiles,
                              r.active
                            );
                            return (
                              r.active &&
                              p.dutyStatus === 'online' &&
                              p.allowNewOrders
                            );
                          });
                          const currentOrderRiderId =
                            orderRiderDraftByOrder[order.orderId] ??
                            order.assignedDeliveryBoyId ??
                            order.assignedRiderId ??
                            activeBoys[0]?.id ??
                            '';
                          const selectedBoy = deliveryBoysList.find(
                            (r) => r.id === currentOrderRiderId
                          );
                          const assignedName =
                            order.assignedDeliveryBoyName ||
                            order.assignedRiderName;
                          const fbKey = `ord:${order.orderId}`;
                          const fbMsg = dispatchFeedbackByOrder[fbKey];
                          return (
                            <div className="p-3 rounded-xl bg-blue-50/80 border border-blue-200 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-xs font-extrabold text-blue-950">
                                  🛵 डिलीवरी बॉय असाइन / बदलें (Assign Order)
                                </span>
                                {assignedName && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${
                                      order.deliveryStatus ===
                                      'Transfer Requested'
                                        ? 'bg-rose-100 border-rose-300 text-rose-900'
                                        : order.deliveryStatus === 'Confirmed'
                                          ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                                          : order.deliveryStatus === 'Delivered'
                                            ? 'bg-emerald-600 border-emerald-700 text-white'
                                            : 'bg-white border-blue-200 text-blue-900'
                                    }`}
                                  >
                                    असाइन: {assignedName} ·{' '}
                                    {order.deliveryStatus || 'Assigned'}
                                  </span>
                                )}
                              </div>
                              {order.deliveryStatus === 'Transfer Requested' &&
                                order.deliveryTransferNote && (
                                  <p className="text-[11px] font-extrabold text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-2.5 py-1.5">
                                    🔁 ट्रांसफर अनुरोध: {order.deliveryTransferNote}
                                  </p>
                                )}
                              {fbMsg && (
                                <p className="text-[11px] font-extrabold text-blue-950 bg-white border border-blue-200 rounded-lg px-2.5 py-1">
                                  {fbMsg}
                                </p>
                              )}
                              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                <select
                                  value={currentOrderRiderId}
                                  onChange={(e) =>
                                    setOrderRiderDraftByOrder((prev) => ({
                                      ...prev,
                                      [order.orderId]: e.target.value,
                                    }))
                                  }
                                  aria-label="डिलीवरी बॉय चुनें (Assign Delivery Boy)"
                                  className="flex-1 min-h-[42px] px-3 rounded-lg bg-white border border-blue-300 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                                >
                                  <option value="">
                                    डिलीवरी बॉय चुनें (Assign Delivery Boy)
                                  </option>
                                  {deliveryBoysList.map((boy) => {
                                    const prof = getRiderDispatchProfile(
                                      boy.id,
                                      storeSettings.riderDispatchProfiles,
                                      boy.active
                                    );
                                    const load = computeRiderLoadStats(
                                      boy.id,
                                      boy.name,
                                      orders
                                    );
                                    const tag = !boy.active
                                      ? ' — बंद'
                                      : prof.dutyStatus === 'blocked'
                                        ? ' — ब्लॉक'
                                        : prof.dutyStatus === 'offline'
                                          ? ' — ऑफ़लाइन'
                                          : !prof.allowNewOrders
                                            ? ' — ऑर्डर बंद'
                                            : load.totalActiveLoad >=
                                                prof.maxActiveLoad
                                              ? ` — ओवर-लोड (${load.totalActiveLoad}/${prof.maxActiveLoad})`
                                              : ` · लोड ${load.totalActiveLoad}/${prof.maxActiveLoad}`;
                                    return (
                                      <option
                                        key={boy.id}
                                        value={boy.id}
                                        disabled={
                                          !boy.active ||
                                          prof.dutyStatus === 'blocked'
                                        }
                                      >
                                        {boy.name} ({boy.mobileMasked}){tag}
                                      </option>
                                    );
                                  })}
                                </select>
                                <button
                                  type="button"
                                  disabled={!selectedBoy}
                                  onClick={() => {
                                    if (!selectedBoy) return;
                                    onAssignOrderRider?.(
                                      order.orderId,
                                      selectedBoy.id,
                                      selectedBoy.name
                                    );
                                    setDispatchFeedbackByOrder((prev) => ({
                                      ...prev,
                                      [fbKey]: `✅ ऑर्डर ${selectedBoy.name} को असाइन हुआ`,
                                    }));
                                  }}
                                  className="min-h-[42px] px-3.5 rounded-lg bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 text-white text-xs font-extrabold cursor-pointer touch-manipulation shrink-0"
                                >
                                  असाइन करें
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const res = selectBestEligibleRider({
                                      kind: 'order',
                                      order,
                                      riders: deliveryBoysList,
                                      profiles:
                                        storeSettings.riderDispatchProfiles,
                                      orders,
                                    });
                                    if (res.rider) {
                                      onAssignOrderRider?.(
                                        order.orderId,
                                        res.rider.id,
                                        res.rider.name,
                                        res.reasonHindi
                                      );
                                      setOrderRiderDraftByOrder((prev) => ({
                                        ...prev,
                                        [order.orderId]: res.rider!.id,
                                      }));
                                      setDispatchFeedbackByOrder((prev) => ({
                                        ...prev,
                                        [fbKey]: `⚡ ${res.reasonHindi}`,
                                      }));
                                    } else {
                                      setDispatchFeedbackByOrder((prev) => ({
                                        ...prev,
                                        [fbKey]: `⚠️ ${res.reasonHindi}`,
                                      }));
                                    }
                                  }}
                                  className="min-h-[42px] px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer touch-manipulation shrink-0"
                                >
                                  ⚡ ऑटो-असाइन
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                        {/* Compact 1-Tap Owner Notification Actions, Delivery Boy Dispatch & Digital Bill */}
                        {(() => {
                          const links = buildAdminOrderActionLinks(
                            order,
                            storeSettings
                          );
                          const riderDigitsRaw = String(
                            storeSettings.deliverySupportNumber || ''
                          ).replace(/\D/g, '');
                          const riderWaPhone =
                            riderDigitsRaw.length === 10
                              ? `91${riderDigitsRaw}`
                              : riderDigitsRaw.length >= 11
                                ? riderDigitsRaw
                                : '';
                          const fullAddr = [
                            order.address,
                            order.landmark ? `Near ${order.landmark}` : '',
                            order.cityState,
                            order.pincode,
                          ]
                            .filter(Boolean)
                            .join(', ');
                          const mapsLink =
                            typeof order.customerLat === 'number' &&
                            typeof order.customerLng === 'number'
                              ? `https://www.google.com/maps/dir/?api=1&destination=${order.customerLat},${order.customerLng}`
                              : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                                  `${fullAddr}, India`
                                )}`;
                          const itemsSummary = order.items
                            .map((it) => `• ${it.quantity}× ${it.title}`)
                            .join('\n');
                          // STRICT PRIVACY: NEVER include order.deliveryOtp in Delivery Boy WhatsApp message!
                          const deliveryBoyDispatchMsg = [
                            `🚚 *${storeSettings.shopName || 'Pankaj Mega Mart'} — Delivery Dispatch*`,
                            `Order ID: *${order.orderId}*`,
                            `ग्राहक: ${order.customerName}`,
                            `मोबाइल: +91 ${String(order.customerMobile || '').replace(/\D/g, '').slice(-10)}`,
                            `पता: ${fullAddr}`,
                            `भुगतान: ${
                              order.paymentMethod === 'COD'
                                ? `COD ₹${order.grandTotal} लेना है`
                                : `Prepaid (₹${order.grandTotal} Paid ✅)`
                            }`,
                            `आइटम:\n${itemsSummary}`,
                            `📍 रास्ता (Maps): ${mapsLink}`,
                            `🔐 सामान देते समय ग्राहक से उनका 4-अंकों का डिलीवरी OTP ज़रूर पूछें।`,
                          ].join('\n');
                          const deliveryBoyWaHref = riderWaPhone
                            ? `https://wa.me/${riderWaPhone}?text=${encodeURIComponent(
                                deliveryBoyDispatchMsg
                              )}`
                            : `https://wa.me/?text=${encodeURIComponent(
                                deliveryBoyDispatchMsg
                              )}`;

                          return (
                            <div className="p-2.5 rounded-xl bg-pink-50/75 border border-pink-200/80 space-y-2">
                              <p className="text-[11px] font-extrabold text-[#9D174D] flex items-center justify-between gap-2 flex-wrap">
                                <span>
                                  ⚡ Owner Quick Alerts &amp; Bill ({links.ownerPhone10} · {links.ownerEmail})
                                </span>
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {order.status !== 'Cancelled' && (
                                  <a
                                    href={deliveryBoyWaHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="min-h-[44px] h-11 px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs active:scale-[0.98] cursor-pointer touch-manipulation"
                                  >
                                    <Truck className="w-3.5 h-3.5 text-[#FFE500] shrink-0" />
                                    <span>📲 डिलीवरी बॉय को WhatsApp पर भेजें</span>
                                  </a>
                                )}
                                <a
                                  href={links.ownerWhatsappUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-[44px] h-11 px-3 rounded-lg bg-[#16A34A] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs active:scale-[0.98] cursor-pointer touch-manipulation"
                                >
                                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>WhatsApp ({links.ownerPhone10})</span>
                                </a>
                                <a
                                  href={links.customerWhatsappUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-[44px] h-11 px-3 rounded-lg bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs active:scale-[0.98] cursor-pointer touch-manipulation"
                                >
                                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                  <span>Customer WA</span>
                                </a>
                                <a
                                  href={links.telegramUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="min-h-[44px] h-11 px-3 rounded-lg bg-[#0088CC] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs active:scale-[0.98] cursor-pointer touch-manipulation"
                                >
                                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                  <span>Telegram ({links.ownerPhone10})</span>
                                </a>
                                <a
                                  href={links.emailUrl}
                                  className="min-h-[44px] h-11 px-3 rounded-lg bg-slate-900 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs active:scale-[0.98] cursor-pointer touch-manipulation"
                                >
                                  <Mail className="w-3.5 h-3.5 text-[#FFE500] shrink-0" />
                                  <span>Email ({links.ownerEmail})</span>
                                </a>
                                <button
                                  type="button"
                                  onClick={() => onViewInvoice(order)}
                                  className="min-h-[44px] h-11 px-3 rounded-lg bg-[#F43397] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs active:scale-[0.98] cursor-pointer touch-manipulation"
                                >
                                  <FileText className="w-3.5 h-3.5 text-[#FFE500] shrink-0" />
                                  <span>
                                    {order.status === 'Cancelled'
                                      ? '📄 Cancel Bill'
                                      : '📄 View Bill / बिल देखें'}
                                  </span>
                                </button>
                              </div>
                            </div>
                          );
                        })()}

                        {/* Delivery Boy Live GPS Link + Owner Live Map Controls */}
                        {order.status !== 'Cancelled' && (
                          <div className="p-3 rounded-xl bg-blue-50/75 border border-blue-200 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#1E3A8A]">
                                <Truck className="w-4 h-4 text-[#2874F0]" />
                                <span>Delivery Boy Live GPS Tracking</span>
                                {order.riderLiveTracking?.isTracking && (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold">
                                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                                    Rider Live
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const riderUrl = `${getActiveAppOrigin()}/?rider=${encodeURIComponent(
                                      order.orderId
                                    )}`;
                                    if (
                                      navigator.clipboard &&
                                      navigator.clipboard.writeText
                                    ) {
                                      void navigator.clipboard
                                        .writeText(riderUrl)
                                        .catch(() => {});
                                    } else {
                                      try {
                                        const ta =
                                          document.createElement('textarea');
                                        ta.value = riderUrl;
                                        document.body.appendChild(ta);
                                        ta.select();
                                        document.execCommand('copy');
                                        document.body.removeChild(ta);
                                      } catch {
                                        // Ignore fallback copy failure
                                      }
                                    }
                                    setCopiedRiderOrderId(order.orderId);
                                    if (copiedRiderTimerRef.current) {
                                      window.clearTimeout(
                                        copiedRiderTimerRef.current
                                      );
                                    }
                                    copiedRiderTimerRef.current =
                                      window.setTimeout(() => {
                                        setCopiedRiderOrderId((prev) =>
                                          prev === order.orderId ? null : prev
                                        );
                                        copiedRiderTimerRef.current = null;
                                      }, 2500);
                                  }}
                                  className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#2874F0] hover:bg-[#1D5FD4] active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer touch-manipulation"
                                >
                                  {copiedRiderOrderId === order.orderId ? (
                                    <>
                                      <Check className="w-4 h-4 text-[#FFE500]" />
                                      <span>Link Copied!</span>
                                    </>
                                  ) : (
                                    <>
                                      <Link2 className="w-4 h-4 text-[#FFE500]" />
                                      <span>Copy Delivery Boy Live Link</span>
                                    </>
                                  )}
                                </button>

                                {onOpenRiderPreview && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenRiderPreview(order.orderId)
                                    }
                                    className="min-h-[44px] h-11 px-3.5 rounded-lg bg-white hover:bg-blue-100 active:scale-[0.98] border border-blue-300 text-[#1E3A8A] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                                  >
                                    <ExternalLink className="w-3.5 h-3.5" />
                                    <span>Open Rider Screen</span>
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedAdminMaps((prev) => ({
                                      ...prev,
                                      [order.orderId]: !(
                                        prev[order.orderId] ??
                                        Boolean(order.riderLiveTracking)
                                      ),
                                    }))
                                  }
                                  className="min-h-[44px] h-11 px-3.5 rounded-lg bg-white hover:bg-orange-50 active:scale-[0.98] border border-orange-300 text-[#FB641B] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                                >
                                  <Navigation className="w-3.5 h-3.5" />
                                  <span>
                                    {(expandedAdminMaps[order.orderId] ??
                                    Boolean(order.riderLiveTracking))
                                      ? 'Hide Live Map'
                                      : 'Live Google Map'}
                                  </span>
                                </button>
                              </div>
                            </div>

                            <p className="text-[11px] text-slate-600 truncate font-mono bg-white/80 px-2.5 py-1 rounded border border-blue-100">
                              {`${getActiveAppOrigin()}/?rider=${encodeURIComponent(order.orderId)}`}
                            </p>

                            {/* Owner Set Delivery Time Selector & Live Countdown Timer */}
                            <div className="p-2.5 rounded-lg bg-white border border-blue-100 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#1E3A8A]">
                                  <Timer className="w-3.5 h-3.5 text-[#FB641B]" />
                                  <span>Set Delivery Time (Starts Live Countdown)</span>
                                </span>
                                {order.deliveryTargetTimestamp && (
                                  <span className="text-[11px] font-bold text-emerald-700 inline-flex items-center gap-1">
                                    <Clock className="w-3 h-3" />
                                    <span>
                                      ETA: {order.deliveryDurationLabel || 'Custom'}
                                    </span>
                                  </span>
                                )}
                              </div>

                              {/* One-Tap Preset Buttons */}
                              <div className="flex flex-wrap gap-2">
                                {DELIVERY_TIME_PRESETS.map((preset) => {
                                  const isSelected =
                                    order.deliveryDurationLabel === preset.label;
                                  return (
                                    <button
                                      key={preset.id}
                                      type="button"
                                      onClick={() =>
                                        onUpdateOrderDeliveryTime(
                                          order.orderId,
                                          Date.now() + preset.durationMs,
                                          preset.label
                                        )
                                      }
                                      className={`min-h-[44px] h-11 px-3 rounded-lg text-xs font-bold border transition-colors active:scale-[0.98] cursor-pointer touch-manipulation ${
                                        isSelected
                                          ? 'bg-[#FB641B] text-white border-[#FB641B]'
                                          : 'bg-slate-50 hover:bg-blue-50 text-slate-800 border-slate-200 hover:border-[#2874F0]'
                                      }`}
                                    >
                                      {preset.label}
                                    </button>
                                  );
                                })}
                              </div>

                              {/* Custom Hours / Days Input */}
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <input
                                  type="number"
                                  min={1}
                                  max={365}
                                  value={
                                    customDeliveryDrafts[order.orderId]?.value ?? ''
                                  }
                                  onChange={(e) =>
                                    setCustomDeliveryDrafts((prev) => ({
                                      ...prev,
                                      [order.orderId]: {
                                        value: e.target.value,
                                        unit: prev[order.orderId]?.unit || 'hours',
                                      },
                                    }))
                                  }
                                  placeholder="Custom time..."
                                  className="w-32 min-h-[44px] h-11 px-3 rounded-lg bg-white border border-slate-300 text-xs text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#2874F0]"
                                />
                                <select
                                  aria-label="Custom delivery unit"
                                  value={
                                    customDeliveryDrafts[order.orderId]?.unit ||
                                    'hours'
                                  }
                                  onChange={(e) =>
                                    setCustomDeliveryDrafts((prev) => ({
                                      ...prev,
                                      [order.orderId]: {
                                        value: prev[order.orderId]?.value || '',
                                        unit: e.target.value as 'hours' | 'days',
                                      },
                                    }))
                                  }
                                  className="min-h-[44px] h-11 px-3 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-800"
                                >
                                  <option value="hours">Hours</option>
                                  <option value="days">Days</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const draft =
                                      customDeliveryDrafts[order.orderId];
                                    const num = Number(draft?.value);
                                    if (!Number.isFinite(num) || num <= 0) return;
                                    const unit = draft?.unit || 'hours';
                                    const ms =
                                      unit === 'days'
                                        ? num * 24 * 60 * 60 * 1000
                                        : num * 60 * 60 * 1000;
                                    const label =
                                      unit === 'days'
                                        ? `${num} ${num === 1 ? 'Day' : 'Days'}`
                                        : `${num} ${num === 1 ? 'Hour' : 'Hours'}`;
                                    onUpdateOrderDeliveryTime(
                                      order.orderId,
                                      Date.now() + ms,
                                      label
                                    );
                                  }}
                                  className="min-h-[44px] h-11 px-4 rounded-lg bg-[#2874F0] hover:bg-[#1D5FD4] active:scale-[0.98] text-white text-xs font-extrabold cursor-pointer touch-manipulation"
                                >
                                  Save Timer
                                </button>
                              </div>

                              {/* Live Countdown Display inside Admin Order Card */}
                              {order.deliveryTargetTimestamp && (
                                <DeliveryCountdownTimer
                                  targetTimestamp={order.deliveryTargetTimestamp}
                                  durationLabel={order.deliveryDurationLabel}
                                  status={order.status}
                                  compact
                                />
                              )}
                            </div>

                            {/* Owner Live Google Maps View */}
                            {(expandedAdminMaps[order.orderId] ??
                              Boolean(order.riderLiveTracking)) && (
                              <LiveOrderMapCard
                                order={order}
                                compact
                                showCountdown={false}
                              />
                            )}
                          </div>
                        )}

                        {/* Live Delivery Location / Rider Note Editor (Visible Live to Customer) */}
                        <div className="p-2.5 rounded-lg bg-[#FAF6F1] border border-[#E7DFD6] space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#5D4037]">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="w-3.5 h-3.5 text-[#3E2723]" />
                              <span>Live Delivery Location / Rider Note</span>
                            </span>
                            {order.trackingLocationNote && (
                              <span className="text-[#15803D] font-semibold truncate max-w-[55%]">
                                Live: {order.trackingLocationNote}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={
                                trackingNoteDrafts[order.orderId] ??
                                order.trackingLocationNote ??
                                ''
                              }
                              onChange={(e) =>
                                setTrackingNoteDrafts((prev) => ({
                                  ...prev,
                                  [order.orderId]: e.target.value,
                                }))
                              }
                              placeholder="e.g. Rider left Kasganj market, arriving in 30 mins"
                              className="flex-1 min-h-[44px] h-11 px-3 rounded-lg bg-white border border-[#D6C9BC] text-xs text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const note = (
                                  trackingNoteDrafts[order.orderId] ??
                                  order.trackingLocationNote ??
                                  ''
                                ).trim();
                                onUpdateOrderTrackingNote(order.orderId, note);
                              }}
                              className="min-h-[44px] h-11 px-4 rounded-lg bg-[#3E2723] hover:bg-[#5D4037] active:scale-[0.98] text-[#FACC15] text-xs font-bold whitespace-nowrap cursor-pointer touch-manipulation"
                            >
                              Update Live
                            </button>
                          </div>
                        </div>

                        <div className="pt-2 border-t border-[#F0E8DF] flex flex-wrap items-center justify-between gap-2 text-xs text-[#5D4037]">
                          <span className="truncate max-w-xl">
                            {order.items
                              .map(
                                (i) =>
                                  `${i.quantity}× ${i.title}${i.selectedSize ? ` (${i.selectedSize})` : ''}`
                              )
                              .join(', ')}
                          </span>
                          <span className="font-bold text-[#231713] tabular-nums">
                            {formatINR(order.grandTotal)} ·{' '}
                            {order.paymentMethod}
                            {order.utrNumber ? ` (UTR: ${order.utrNumber})` : ''}
                            {order.codFee && order.codFee > 0
                              ? ` · COD Fee ₹${order.codFee}`
                              : ''}
                          </span>
                        </div>
                        {order.paymentProofUrl && (
                          <div className="pt-2 border-t border-[#F0E8DF] flex items-center gap-3">
                            <img
                              src={order.paymentProofUrl}
                              alt={`Payment proof for ${order.orderId}`}
                              className="w-14 h-14 rounded-lg object-cover border border-[#D6C9BC]"
                              loading="lazy"
                              decoding="async"
                            />
                            <div className="text-xs text-[#5D4037]">
                              <p className="font-bold text-[#15803D]">
                                Payment Screenshot Attached
                              </p>
                              <a
                                href={order.paymentProofUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="underline font-semibold text-[#3E2723]"
                              >
                                Open full proof image
                              </a>
                            </div>
                          </div>
                        )}
                      </div>
                    );

                    return (
                      <div className="space-y-4">
                        {activeAndRecentOrders.length > 0 ? (
                          <div className="space-y-3">
                            {activeAndRecentOrders.map(renderAdminOrderCard)}
                          </div>
                        ) : (
                          <div className="py-8 text-center rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] text-xs sm:text-sm text-[#795548]">
                            No active or recent orders (within {archiveDays} days) in this filter.
                          </div>
                        )}

                        {archivedDeliveredOrders.length > 0 && (
                          <div className="rounded-xl border border-[#D6C9BC] bg-[#F7F3EE] overflow-hidden">
                            <button
                              type="button"
                              onClick={() =>
                                setShowArchivedOrders((prev) => !prev)
                              }
                              className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[#EFE7DF] transition-colors"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <Archive className="w-4 h-4 text-[#5D4037] shrink-0" />
                                <span className="font-display font-bold text-xs sm:text-sm text-[#231713] truncate">
                                  Auto-Archived (&gt;{archiveDays} Days) (
                                  {archivedDeliveredOrders.length})
                                </span>
                              </div>
                              <span className="text-[11px] font-bold text-[#5D4037] inline-flex items-center gap-1 shrink-0">
                                <span>
                                  {showArchivedOrders ? 'Hide' : 'Show'}
                                </span>
                                {showArchivedOrders ? (
                                  <ChevronUp className="w-4 h-4" />
                                ) : (
                                  <ChevronDown className="w-4 h-4" />
                                )}
                              </span>
                            </button>
                            {showArchivedOrders && (
                              <div className="p-3 sm:p-4 pt-2 border-t border-[#E7DFD6] space-y-3">
                                <p className="text-[11px] text-[#795548]">
                                  Delivered &amp; Cancelled orders older than {archiveDays} days are
                                  automatically archived by auto-system to keep your active dashboard clean and fast.
                                </p>
                                {archivedDeliveredOrders.map(
                                  renderAdminOrderCard
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()
                )}
              </div>
            )}

            {/* TAB: CUSTOMER COMPLAINTS (#CMP...) MANAGER */}
            {activeTab === 'complaints' && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display font-extrabold text-base text-slate-900 flex items-center gap-2">
                      <ShieldAlert className="w-5 h-5 text-[#F43397]" />
                      <span>ग्राहक शिकायतें / Customer Complaints</span>
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">
                      चैट या वॉइस कॉल से दर्ज सभी शिकायतें सीधे Firestore से यहाँ दिखती हैं।
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
                    <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800">
                      Urgent Open: {openComplaintsCount}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-800">
                      ऑटो-सिस्टम द्वारा हल: {totalAiResolvedInStore}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800">
                      Resolved:{' '}
                      {complaints.filter((c) => c.status === 'Resolved').length}
                    </span>
                  </div>
                </div>

                {complaints.length === 0 ? (
                  <div className="py-12 px-4 text-center rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                    <ShieldAlert className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="font-bold text-sm text-slate-800">
                      अभी कोई शिकायत दर्ज नहीं है।
                    </p>
                    <p className="text-xs text-slate-500">
                      फालतू व स्पैम मैसेज ऑटो-सिस्टम अपने आप हटा देता है और ज़रूरी ग्राहक शिकायतें यहाँ दिखती हैं।
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {complaints.map((cmp) => {
                      const isAiResolved = cmp.status === 'Auto-Resolved by AI';
                      const isResolved =
                        cmp.status === 'Resolved' || isAiResolved;
                      const phoneDigits = String(
                        cmp.customerMobile || ''
                      ).replace(/\D/g, '');
                      const waNum =
                        phoneDigits.length === 10
                          ? `91${phoneDigits}`
                          : phoneDigits;
                      const noteVal =
                        complaintNoteDrafts[cmp.complaintId] ??
                        cmp.adminNote ??
                        cmp.aiReply ??
                        '';
                      const replyText = `नमस्ते ${cmp.customerName} जी, Pankaj Mega Mart कस्टमर केयर से आपकी शिकायत ${cmp.complaintId}${cmp.orderId ? ` (ऑर्डर ${cmp.orderId})` : ''} के संबंध में अपडेट: ${noteVal.trim() || 'हमने आपकी समस्या का समाधान कर दिया है।'} धन्यवाद!`;
                      const waUrl = `https://wa.me/${waNum}?text=${encodeURIComponent(replyText)}`;
                      const mailUrl = `mailto:${encodeURIComponent(cmp.customerEmail || '')}?subject=${encodeURIComponent(`Pankaj Mega Mart Complaint Update: ${cmp.complaintId}`)}&body=${encodeURIComponent(replyText)}`;

                      return (
                        <div
                          key={cmp.complaintId}
                          className={`p-4 rounded-2xl border space-y-3 ${
                            isAiResolved
                              ? 'bg-indigo-50/40 border-indigo-200'
                              : isResolved
                                ? 'bg-emerald-50/40 border-emerald-200'
                                : 'bg-white border-rose-300 shadow-2xs'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-display font-extrabold text-sm text-slate-900">
                                  {cmp.complaintId}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                                    isAiResolved
                                      ? 'bg-indigo-600 text-white'
                                      : isResolved
                                        ? 'bg-emerald-600 text-white'
                                        : 'bg-rose-600 text-white'
                                  }`}
                                >
                                  {isAiResolved ? 'ऑटो-सिस्टम द्वारा हल' : cmp.status}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-pink-100 text-[#BE185D] text-[10px] font-bold">
                                  {cmp.channel === 'ai-voice'
                                    ? 'Customer Call'
                                    : cmp.channel === 'ai-chat'
                                      ? 'Customer Chat'
                                      : 'Direct'}
                                </span>
                                {cmp.orderId && (
                                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold">
                                    Order: {cmp.orderId}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs font-bold text-slate-800">
                                {cmp.customerName} · +91 {cmp.customerMobile}
                                {cmp.customerEmail
                                  ? ` · ${cmp.customerEmail}`
                                  : ''}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                दर्ज समय: {cmp.createdAt}
                                {cmp.resolvedAt
                                  ? ` · Resolved: ${cmp.resolvedAt}`
                                  : ''}
                              </p>
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                const nowStr = new Date().toLocaleString(
                                  'en-IN',
                                  {
                                    day: '2-digit',
                                    month: 'short',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  }
                                );
                                onUpdateComplaint(cmp.complaintId, {
                                  status: isResolved ? 'Open' : 'Resolved',
                                  adminNote: noteVal.trim() || undefined,
                                  resolvedAt: isResolved ? undefined : nowStr,
                                });
                              }}
                              className={`min-h-[44px] px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation ${
                                isResolved
                                  ? 'bg-slate-200 text-slate-800'
                                  : 'bg-emerald-600 text-white shadow-xs'
                              }`}
                            >
                              <Check className="w-4 h-4" />
                              <span>
                                {isResolved ? 'Reopen' : 'Mark Resolved'}
                              </span>
                            </button>
                          </div>

                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs sm:text-sm text-slate-900 font-medium">
                            {cmp.issue}
                          </div>

                          {cmp.aiReply && (
                            <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 space-y-1">
                              <p className="font-extrabold text-[11px] text-indigo-800">
                                🤖 ऑटो-सिस्टम द्वारा भेजा गया हिंदी जवाब:
                              </p>
                              <p className="leading-relaxed">{cmp.aiReply}</p>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={noteVal}
                              onChange={(e) =>
                                setComplaintNoteDrafts((prev) => ({
                                  ...prev,
                                  [cmp.complaintId]: e.target.value,
                                }))
                              }
                              placeholder="समाधान नोट लिखें (WhatsApp/Email में भी जाएगा)..."
                              className="flex-1 min-w-[200px] min-h-[44px] px-3 rounded-xl bg-white border border-slate-300 text-xs text-slate-900"
                            />
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="min-h-[44px] px-3.5 rounded-xl bg-[#16A34A] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                            >
                              <MessageCircle className="w-4 h-4" />
                              <span>WhatsApp Reply</span>
                            </a>
                            <a
                              href={mailUrl}
                              className="min-h-[44px] px-3.5 rounded-xl bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                            >
                              <Mail className="w-4 h-4 text-[#FFE500]" />
                              <span>Email Reply</span>
                            </a>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* TAB 2B: REVIEWS, Q&A & REPLACEMENT REQUESTS MODERATION (FEATURES 44, 45, 46) */}
            {activeTab === 'reviews' && (
              <div className="space-y-6">
                {/* 1. Replacement Requests Queue (Feature 44) */}
                <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                  <h3 className="font-display font-bold text-sm text-[#231713] flex items-center gap-1.5">
                    <RefreshCw className="w-4 h-4 text-[#5D4037]" />
                    <span>
                      Customer Replacement Requests ({replacementRequests.length})
                    </span>
                  </h3>
                  {replacementRequests.length === 0 ? (
                    <p className="text-xs text-[#795548]">
                      No replacement requests submitted yet.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {replacementRequests.map((req) => (
                        <div
                          key={req.id}
                          className="p-3 rounded-xl bg-[#FFFDF9] border border-[#E7DFD6] space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-bold text-[#231713]">
                                {req.orderId} · {req.itemTitle}
                                {req.requestedSize
                                  ? ` → Size ${req.requestedSize}`
                                  : ''}
                              </span>
                              <p className="text-[#5D4037]">
                                {req.customerName} ({req.customerMobile}) ·{' '}
                                {req.createdAt}
                              </p>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded font-bold ${
                                req.status === 'Approved'
                                  ? 'bg-emerald-100 text-[#15803D]'
                                  : req.status === 'Rejected'
                                    ? 'bg-red-100 text-red-700'
                                    : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {req.status}
                            </span>
                          </div>
                          <p className="text-[#3E2723]">
                            Reason: {req.requestedReason}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              value={
                                repNoteDrafts[req.id] ?? req.adminNote ?? ''
                              }
                              onChange={(e) =>
                                setRepNoteDrafts((prev) => ({
                                  ...prev,
                                  [req.id]: e.target.value,
                                }))
                              }
                              placeholder="Optional note to customer (e.g. Pickup scheduled tomorrow)"
                              className="flex-1 min-w-[180px] h-8 px-2.5 rounded-lg bg-[#F7F3EE] border border-[#D6C9BC] text-xs"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateReplacementRequest(
                                  req.id,
                                  'Approved',
                                  repNoteDrafts[req.id] ?? req.adminNote
                                )
                              }
                              className="h-8 px-3 rounded-lg bg-[#15803D] text-white font-bold"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateReplacementRequest(
                                  req.id,
                                  'Rejected',
                                  repNoteDrafts[req.id] ?? req.adminNote
                                )
                              }
                              className="h-8 px-3 rounded-lg bg-red-600 text-white font-bold"
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 2. Customer Photo Reviews Moderation (Feature 45) */}
                <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                  <h3 className="font-display font-bold text-sm text-[#231713] flex items-center gap-1.5">
                    <Star className="w-4 h-4 text-[#D97706]" />
                    <span>Customer Photo Reviews ({reviews.length})</span>
                  </h3>
                  {reviews.length === 0 ? (
                    <p className="text-xs text-[#795548]">
                      No customer photo reviews submitted yet.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {reviews.map((rev) => (
                        <div
                          key={rev.id}
                          className="p-3 rounded-xl bg-[#FFFDF9] border border-[#E7DFD6] space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-bold text-[#231713]">
                                {rev.rating}★ · {rev.customerName}{' '}
                                <span className="font-normal text-[#795548]">
                                  on {rev.productTitle} ({rev.createdAt})
                                </span>
                              </p>
                              <p className="text-[#3E2723] mt-1">
                                {rev.comment}
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateReview(rev.id, {
                                    approved: !rev.approved,
                                  })
                                }
                                className={`h-8 px-2.5 rounded-lg font-bold border inline-flex items-center gap-1 ${
                                  rev.approved
                                    ? 'bg-emerald-50 text-[#15803D] border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {rev.approved ? (
                                  <>
                                    <Eye className="w-3.5 h-3.5" />
                                    <span>Approved</span>
                                  </>
                                ) : (
                                  <>
                                    <EyeOff className="w-3.5 h-3.5" />
                                    <span>Hidden</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteReview(rev.id)}
                                aria-label="Delete review"
                                className="w-8 h-8 rounded-lg border border-red-200 text-red-700 flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          {rev.photoUrl && (
                            <img
                              src={rev.photoUrl}
                              alt="Customer review"
                              className="w-16 h-16 rounded-lg object-cover border border-[#E7DFD6]"
                              loading="lazy"
                              decoding="async"
                            />
                          )}
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={
                                replyDrafts[rev.id] ?? rev.adminReply ?? ''
                              }
                              onChange={(e) =>
                                setReplyDrafts((prev) => ({
                                  ...prev,
                                  [rev.id]: e.target.value,
                                }))
                              }
                              placeholder="Write store reply to this review..."
                              className="flex-1 h-8 px-2.5 rounded-lg bg-[#F7F3EE] border border-[#D6C9BC] text-xs"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateReview(rev.id, {
                                  adminReply: (
                                    replyDrafts[rev.id] ??
                                    rev.adminReply ??
                                    ''
                                  ).trim(),
                                })
                              }
                              className="h-8 px-3 rounded-lg bg-[#3E2723] text-[#FACC15] font-bold"
                            >
                              Save Reply
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* 3. Customer Q&A Manager (Feature 46) */}
                <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                  <h3 className="font-display font-bold text-sm text-[#231713] flex items-center gap-1.5">
                    <HelpCircle className="w-4 h-4 text-[#5D4037]" />
                    <span>Customer Q&amp;A ({questions.length})</span>
                  </h3>
                  {questions.length === 0 ? (
                    <p className="text-xs text-[#795548]">
                      No customer questions asked yet.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {questions.map((qa) => (
                        <div
                          key={qa.id}
                          className="p-3 rounded-xl bg-[#FFFDF9] border border-[#E7DFD6] space-y-2 text-xs"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="font-bold text-[#231713]">
                                Q: {qa.question}
                              </p>
                              <p className="text-[#795548]">
                                {qa.productTitle} · Asked by {qa.customerName}{' '}
                                ({qa.createdAt})
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateQuestion(qa.id, {
                                    visible: !qa.visible,
                                  })
                                }
                                className={`h-8 px-2.5 rounded-lg font-bold border ${
                                  qa.visible
                                    ? 'bg-emerald-50 text-[#15803D] border-emerald-200'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                {qa.visible ? 'Visible' : 'Hidden'}
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteQuestion(qa.id)}
                                aria-label="Delete question"
                                className="w-8 h-8 rounded-lg border border-red-200 text-red-700 flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={answerDrafts[qa.id] ?? qa.answer ?? ''}
                              onChange={(e) =>
                                setAnswerDrafts((prev) => ({
                                  ...prev,
                                  [qa.id]: e.target.value,
                                }))
                              }
                              placeholder="Type your store answer..."
                              className="flex-1 h-8 px-2.5 rounded-lg bg-[#F7F3EE] border border-[#D6C9BC] text-xs"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                onUpdateQuestion(qa.id, {
                                  answer: (
                                    answerDrafts[qa.id] ??
                                    qa.answer ??
                                    ''
                                  ).trim(),
                                })
                              }
                              className="h-8 px-3 rounded-lg bg-[#3E2723] text-[#FACC15] font-bold"
                            >
                              Save Answer
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: PRODUCTS, LOW STOCK ALERTS, CLONE & BULK PRICE UPDATE */}
            {activeTab === 'products' && (
              <div className="space-y-6">
                {/* Top Action Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display font-bold text-base text-[#231713]">
                      Product Catalog &amp; Color-Wise Inventory
                    </h3>
                    <p className="text-xs text-[#795548]">
                      Add 6–8 angle photos per color, video URLs, specs, sizes &amp; stock counts.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProduct(null);
                      setEditorOpen(true);
                    }}
                    className="h-10 px-4 rounded-xl bg-[#3E2723] hover:bg-[#5D4037] text-[#FFFDF9] text-sm font-bold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4 text-[#FACC15]" />
                    <span>Add New Product</span>
                  </button>
                </div>

                {/* Feature 13: Low Stock Warning Alert Panel */}
                {lowStockAlerts.length > 0 && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-amber-900 font-display font-bold text-sm">
                        <AlertTriangle className="w-4 h-4 text-amber-700" />
                        <span>
                          Low Stock Alerts ({lowStockAlerts.length} sizes ≤{' '}
                          {storeSettings.lowStockThreshold} pcs)
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                        <span>Alert at ≤</span>
                        <input
                          type="number"
                          min={1}
                          max={20}
                          value={storeSettings.lowStockThreshold}
                          onChange={(e) =>
                            commitSettings({
                              ...storeSettings,
                              lowStockThreshold: Math.max(
                                1,
                                Number(e.target.value) || 2
                              ),
                            })
                          }
                          className="w-14 h-7 px-2 rounded bg-white border border-amber-400 text-center font-bold tabular-nums"
                        />
                        <span>pcs</span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto pr-1">
                      {lowStockAlerts.slice(0, 12).map((alert, i) => (
                        <div
                          key={`${alert.productId}-${alert.colorIndex}-${alert.size}-${i}`}
                          className="p-2 rounded-lg bg-white border border-amber-200 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-[#231713] truncate">
                              {alert.productTitle}
                            </p>
                            <p className="text-[#795548]">
                              {alert.colorName} · Size {alert.size} —{' '}
                              <strong
                                className={
                                  alert.qty === 0
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                                }
                              >
                                {alert.qty === 0
                                  ? 'OUT OF STOCK'
                                  : `Only ${alert.qty} left`}
                              </strong>
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              handleQuickRestock(
                                alert.productId,
                                alert.colorIndex,
                                alert.size
                              )
                            }
                            className="h-7 px-2.5 rounded bg-[#3E2723] text-[#FACC15] font-bold whitespace-nowrap shrink-0"
                          >
                            +5 Stock
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Feature 15: Bulk Price Update Tool */}
                <form
                  onSubmit={handleApplyBulkPrice}
                  className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3"
                >
                  <div className="flex items-center gap-2 font-display font-bold text-sm text-[#231713]">
                    <Percent className="w-4 h-4 text-[#5D4037]" />
                    <span>Bulk Price Update (One-Click ₹ or %)</span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                    <select
                      value={bulkScope}
                      onChange={(e) =>
                        setBulkScope(
                          e.target.value as 'all' | 'selected' | 'category'
                        )
                      }
                      className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-semibold"
                    >
                      <option value="all">All Products ({products.length})</option>
                      <option value="selected">
                        Checked ({selectedProductIds.length})
                      </option>
                      <option value="category">By Category</option>
                    </select>

                    {bulkScope === 'category' && (
                      <select
                        value={bulkCategory}
                        onChange={(e) => setBulkCategory(e.target.value)}
                        className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-semibold"
                      >
                        {storeSettings.categories
                          .filter((c) => c.id !== 'All')
                          .map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                      </select>
                    )}

                    <select
                      value={bulkDirection}
                      onChange={(e) =>
                        setBulkDirection(
                          e.target.value as 'increase' | 'decrease'
                        )
                      }
                      className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-semibold"
                    >
                      <option value="decrease">Decrease Price</option>
                      <option value="increase">Increase Price</option>
                    </select>

                    <select
                      value={bulkMode}
                      onChange={(e) =>
                        setBulkMode(e.target.value as 'percent' | 'flat')
                      }
                      className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-semibold"
                    >
                      <option value="percent">By %</option>
                      <option value="flat">By Flat ₹</option>
                    </select>

                    <input
                      type="number"
                      min={1}
                      value={bulkAmount}
                      onChange={(e) => setBulkAmount(e.target.value)}
                      className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-bold tabular-nums"
                    />

                    <button
                      type="submit"
                      className="h-9 px-3 rounded-lg bg-[#3E2723] hover:bg-[#5D4037] text-[#FACC15] text-xs font-bold whitespace-nowrap"
                    >
                      Apply Bulk Update
                    </button>
                  </div>

                  {bulkNotice && (
                    <p className="text-xs font-bold text-[#15803D]">
                      {bulkNotice}
                    </p>
                  )}
                </form>

                {/* Quick Filter Chips: All, Missing/Broken Image, Out of Stock, Other Stores */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setProductListFilter('all')}
                    className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                      productListFilter === 'all'
                        ? 'bg-[#3E2723] text-[#FFFDF9] border-[#3E2723]'
                        : 'bg-[#FFFDF9] text-[#5D4037] border-[#D6C9BC] hover:bg-[#F7F3EE]'
                    }`}
                  >
                    All ({products.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setProductListFilter('broken-image')}
                    className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                      productListFilter === 'broken-image'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-amber-50 text-amber-900 border-amber-300 hover:bg-amber-100'
                    }`}
                  >
                    Missing / Broken Image ({productFilterStats.brokenOrMissing})
                  </button>
                  <button
                    type="button"
                    onClick={() => setProductListFilter('out-of-stock')}
                    className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                      productListFilter === 'out-of-stock'
                        ? 'bg-red-700 text-white border-red-700'
                        : 'bg-red-50 text-red-800 border-red-200 hover:bg-red-100'
                    }`}
                  >
                    Out of Stock ({productFilterStats.outOfStock})
                  </button>
                  {productFilterStats.otherStore > 0 && (
                    <button
                      type="button"
                      onClick={() => setProductListFilter('other-store')}
                      className={`h-8 px-3 rounded-lg text-xs font-bold border cursor-pointer transition-colors ${
                        productListFilter === 'other-store'
                          ? 'bg-purple-700 text-white border-purple-700'
                          : 'bg-purple-50 text-purple-900 border-purple-200 hover:bg-purple-100'
                      }`}
                    >
                      Other Stores ({productFilterStats.otherStore})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPurgeNotice('');
                      setShowPurgeConfirm((v) => !v);
                    }}
                    className="h-8 px-3 rounded-lg text-xs font-extrabold border border-rose-300 bg-rose-50 hover:bg-rose-100 text-rose-800 inline-flex items-center gap-1.5 cursor-pointer transition-colors ml-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      Purge Broken / Demo Items ({purgeAnalysis.removed.length})
                    </span>
                  </button>
                </div>

                {showPurgeConfirm && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border-2 border-rose-300 space-y-2.5">
                    {purgeAnalysis.removed.length > 0 ? (
                      <>
                        <p className="text-xs font-extrabold text-rose-950">
                          Confirm Purge: Remove {purgeAnalysis.removed.length}{' '}
                          junk/broken item(s)?
                        </p>
                        <p className="text-[11px] font-semibold text-rose-800">
                          Broken / missing image: {purgeAnalysis.brokenCount} · Demo /
                          sample / malformed: {purgeAnalysis.demoCount} · Duplicates:{' '}
                          {purgeAnalysis.duplicateCount}. Valid real products (
                          {purgeAnalysis.kept.length}) will stay intact.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              const removedCount = purgeAnalysis.removed.length;
                              onBulkUpdateProducts(purgeAnalysis.kept);
                              setShowPurgeConfirm(false);
                              setProductListFilter('all');
                              setPurgeNotice(
                                `Removed ${removedCount} broken/demo/duplicate item(s). ${purgeAnalysis.kept.length} valid product(s) kept.`
                              );
                            }}
                            className="h-9 px-3.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-extrabold cursor-pointer"
                          >
                            Confirm Purge ({purgeAnalysis.removed.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setShowPurgeConfirm(false)}
                            className="h-9 px-3 rounded-lg bg-white border border-rose-300 text-rose-900 text-xs font-bold cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-bold text-emerald-800">
                          Catalog is clean — 0 broken, demo, or duplicate items found.
                        </p>
                        <button
                          type="button"
                          onClick={() => setShowPurgeConfirm(false)}
                          className="h-8 px-3 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                        >
                          Close
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {purgeNotice && (
                  <p className="text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                    {purgeNotice}
                  </p>
                )}

                {/* Product List with Quick Stock Toggle, Full Edit, Clone & Delete */}
                <div className="space-y-2.5">
                  {filteredAdminProducts.length === 0 && (
                    <div className="p-6 rounded-xl border border-dashed border-[#D6C9BC] bg-[#FFFDF9] text-center text-xs font-semibold text-[#795548]">
                      No products match this filter.
                    </div>
                  )}
                  {filteredAdminProducts.map((p) => {
                    const isChecked = selectedProductIds.includes(p.id);
                    const isMissingImg = isProductMissingImage(p);
                    const isBrokenImg = Boolean(brokenProductImageIds[p.id]);
                    const isOtherStore = !isPankajMegaMartProduct(p);
                    const thumbUrl = getProductEffectiveImage(p);
                    return (
                      <div
                        key={p.id}
                        className="p-3.5 rounded-xl border border-[#E7DFD6] bg-[#FFFDF9] flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() =>
                              setSelectedProductIds((prev) =>
                                prev.includes(p.id)
                                  ? prev.filter((id) => id !== p.id)
                                  : [...prev, p.id]
                              )
                            }
                            aria-label={`Select ${p.title} for bulk update`}
                            className="w-4 h-4 accent-[#3E2723] shrink-0"
                          />
                          <div className="w-12 h-12 rounded-lg overflow-hidden border border-[#E7DFD6] bg-white shrink-0">
                            <ProductVisual
                              product={p}
                              imageOverride={thumbUrl || undefined}
                              fit="cover"
                              className="w-12 h-12"
                              onImageError={() =>
                                setBrokenProductImageIds((prev) =>
                                  prev[p.id] ? prev : { ...prev, [p.id]: true }
                                )
                              }
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="font-semibold text-sm text-[#231713] truncate">
                              {p.title}
                            </p>
                            <p className="text-xs text-[#795548] tabular-nums">
                              {p.primaryCategory} · {formatINR(p.price)}{' '}
                              <span className="line-through">
                                {formatINR(p.mrp)}
                              </span>{' '}
                              · {p.colors.length} colors · {p.sizes.length} sizes
                            </p>
                            {(isMissingImg || isBrokenImg || isOtherStore) && (
                              <div className="flex flex-wrap items-center gap-1 mt-1">
                                {(isMissingImg || isBrokenImg) && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                                    {isMissingImg ? 'Missing Image' : 'Broken Image'}
                                  </span>
                                )}
                                {isOtherStore && (
                                  <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-900 text-[10px] font-bold">
                                    Other Store: {p.sellerShopName || 'Partner'}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          {/* 1-Tap WhatsApp Promo & Catalog Share Generator */}
                          <button
                            type="button"
                            onClick={() => openPromoForProduct(p)}
                            title="WhatsApp प्रचार बनाएँ (Create Promo)"
                            className="h-8 px-2.5 rounded-lg bg-[#25D366] hover:bg-[#1ebe5d] text-white text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                          >
                            <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>📲 WhatsApp प्रचार बनाएँ</span>
                          </button>

                          {/* Feature 8: One-Click Stock Toggle */}
                          <button
                            type="button"
                            onClick={() =>
                              onUpdateProduct(p.id, { inStock: !p.inStock })
                            }
                            className={`h-8 px-2.5 rounded-lg text-xs font-bold border ${
                              p.inStock
                                ? 'bg-emerald-50 text-[#15803D] border-emerald-200'
                                : 'bg-red-50 text-red-700 border-red-200'
                            }`}
                          >
                            {p.inStock ? 'In Stock' : 'Out of Stock'}
                          </button>

                          {/* Feature 9: Clone / Duplicate Product */}
                          <button
                            type="button"
                            onClick={() => handleCloneProduct(p)}
                            title="Clone product"
                            className="h-8 px-2.5 rounded-lg border border-[#D6C9BC] text-[#5D4037] hover:bg-[#F7F3EE] text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            <span>Clone</span>
                          </button>

                          {/* Full Editor (Photos, Colors, Sizes, Specs, Video) */}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingProduct(p);
                              setEditorOpen(true);
                            }}
                            className="h-8 px-2.5 rounded-lg bg-[#3E2723] text-[#FFFDF9] hover:bg-[#5D4037] text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProduct(p.id);
                              setSelectedProductIds((prev) =>
                                prev.filter((id) => id !== p.id)
                              );
                            }}
                            aria-label={`Delete ${p.title}`}
                            title={`Delete ${p.title}`}
                            className="h-8 px-2.5 rounded-lg border border-red-300 bg-red-50 text-red-700 hover:bg-red-100 text-xs font-bold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 3: CATEGORY & SUB-CATEGORY MANAGER (FEATURE 10) */}
            {activeTab === 'categories' && (
              <div className="space-y-5 max-w-3xl">
                <form
                  onSubmit={handleAddCategory}
                  className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] flex flex-wrap gap-2"
                >
                  <input
                    type="text"
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="Create new main category (e.g. Electronics, Home Decor)"
                    className="flex-1 min-w-[200px] h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                  />
                  <button
                    type="submit"
                    className="h-10 px-4 rounded-lg bg-[#3E2723] text-[#FFFDF9] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4 text-[#FACC15]" />
                    <span>Add Category</span>
                  </button>
                </form>

                <div className="space-y-3">
                  {storeSettings.categories.map((cat, idx) => (
                    <div
                      key={cat.id}
                      className="p-4 rounded-xl border border-[#E7DFD6] bg-[#FFFDF9] space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 flex-1 min-w-[180px]">
                          <input
                            type="text"
                            value={cat.label}
                            onChange={(e) =>
                              handleRenameCategory(cat.id, e.target.value)
                            }
                            aria-label={`Rename category ${cat.id}`}
                            className="h-9 px-3 rounded-lg bg-[#F7F3EE] border border-[#D6C9BC] text-sm font-bold text-[#231713] w-full max-w-xs"
                          />
                          {!cat.visible && (
                            <span className="text-[11px] font-bold text-red-700">
                              Hidden
                            </span>
                          )}
                        </div>

                        {cat.id !== 'All' && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={idx <= 1}
                              onClick={() => handleMoveCategory(idx, -1)}
                              aria-label="Move up"
                              className="w-8 h-8 rounded-lg border border-[#D6C9BC] disabled:opacity-35 flex items-center justify-center"
                            >
                              <ArrowUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={idx >= storeSettings.categories.length - 1}
                              onClick={() => handleMoveCategory(idx, 1)}
                              aria-label="Move down"
                              className="w-8 h-8 rounded-lg border border-[#D6C9BC] disabled:opacity-35 flex items-center justify-center"
                            >
                              <ArrowDown className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleToggleCategoryVisible(cat.id)
                              }
                              className={`h-8 px-2.5 rounded-lg text-xs font-bold border inline-flex items-center gap-1 ${
                                cat.visible
                                  ? 'bg-emerald-50 text-[#15803D] border-emerald-200'
                                  : 'bg-slate-100 text-slate-600 border-slate-300'
                              }`}
                            >
                              {cat.visible ? (
                                <>
                                  <Eye className="w-3.5 h-3.5" />
                                  <span>Visible</span>
                                </>
                              ) : (
                                <>
                                  <EyeOff className="w-3.5 h-3.5" />
                                  <span>Hidden</span>
                                </>
                              )}
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Sub-Categories */}
                      {cat.id !== 'All' && (
                        <div className="pt-2 border-t border-[#F0E8DF] space-y-2">
                          <div className="flex flex-wrap gap-1.5">
                            {cat.subCategories.map((sub) => (
                              <span
                                key={sub}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#F7F3EE] border border-[#E7DFD6] text-xs font-semibold text-[#5D4037]"
                              >
                                {sub}
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleRemoveSubCategory(cat.id, sub)
                                  }
                                  className="text-red-700 hover:text-red-900"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              value={subInputs[cat.id] || ''}
                              onChange={(e) =>
                                setSubInputs((prev) => ({
                                  ...prev,
                                  [cat.id]: e.target.value,
                                }))
                              }
                              placeholder={`Add sub-category to ${cat.label}...`}
                              className="flex-1 max-w-xs h-8 px-2.5 rounded-lg bg-[#F7F3EE] border border-[#D6C9BC] text-xs"
                            />
                            <button
                              type="button"
                              onClick={() => handleAddSubCategory(cat.id)}
                              className="h-8 px-3 rounded-lg bg-[#5D4037] text-white text-xs font-bold"
                            >
                              + Sub-Category
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB 4: SLIDING BANNERS, TICKER & COUPON MAKER (FEATURES 11 & 12) */}
            {activeTab === 'banners' && (
              <div className="space-y-6">
                {/* Top Offer Ticker */}
                <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display font-bold text-sm text-[#231713]">
                      Top Scrolling Offer Ticker
                    </h3>
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-[#3E2723]">
                      <input
                        type="checkbox"
                        checked={settingsDraft.showOfferTicker}
                        onChange={(e) => {
                          const next = {
                            ...settingsDraft,
                            showOfferTicker: e.target.checked,
                          };
                          commitSettings(next);
                        }}
                        className="w-4 h-4 accent-[#3E2723]"
                      />
                      <span>Show Ticker</span>
                    </label>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={settingsDraft.offerTicker}
                      onChange={(e) =>
                        setSettingsDraft((prev) => ({
                          ...prev,
                          offerTicker: e.target.value,
                        }))
                      }
                      className="flex-1 h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => commitSettings(settingsDraft)}
                      className="h-10 px-4 rounded-lg bg-[#3E2723] text-[#FFFDF9] text-xs font-bold"
                    >
                      Save Ticker
                    </button>
                  </div>
                </div>

                {/* Unlimited Promotional Banners & Video Ads Manager */}
                <AdminBannersVideosTab
                  products={products}
                  heroBanners={heroBanners}
                  videoAds={videoAds}
                  storeSettings={storeSettings}
                  heroSliderEnabled={settingsDraft.featureFlags.heroSlider}
                  onToggleHeroSlider={() => toggleFlag('heroSlider')}
                  onUpdateHeroBanners={onUpdateHeroBanners}
                  onUpdateVideoAds={(ads) => onUpdateVideoAds?.(ads)}
                />

                {/* Feature 12: Coupon Code & Discount Maker */}
                <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="font-display font-bold text-sm text-[#231713] flex items-center gap-1.5">
                      <Tag className="w-4 h-4 text-[#5D4037]" />
                      <span>Coupon Code &amp; Discount Maker</span>
                    </h3>
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-[#3E2723]">
                      <input
                        type="checkbox"
                        checked={settingsDraft.featureFlags.couponsEnabled}
                        onChange={() => toggleFlag('couponsEnabled')}
                        className="w-4 h-4 accent-[#3E2723]"
                      />
                      <span>Coupons Enabled</span>
                    </label>
                  </div>

                  <form
                    onSubmit={handleCreateCoupon}
                    className="grid grid-cols-2 sm:grid-cols-6 gap-2"
                  >
                    <input
                      type="text"
                      required
                      value={cpnCode}
                      onChange={(e) => setCpnCode(e.target.value.toUpperCase())}
                      placeholder="Code (ZIVKO50)"
                      className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-bold uppercase"
                    />
                    <select
                      value={cpnType}
                      onChange={(e) =>
                        setCpnType(e.target.value as 'flat' | 'percent')
                      }
                      className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-semibold"
                    >
                      <option value="flat">Flat ₹ OFF</option>
                      <option value="percent">% OFF</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={cpnValue}
                      onChange={(e) => setCpnValue(e.target.value)}
                      placeholder="Value"
                      className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs tabular-nums"
                    />
                    <input
                      type="number"
                      min={0}
                      value={cpnMinOrder}
                      onChange={(e) => setCpnMinOrder(e.target.value)}
                      placeholder="Min Order ₹"
                      className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs tabular-nums"
                    />
                    <input
                      type="number"
                      min={1}
                      value={cpnMaxCap}
                      onChange={(e) => setCpnMaxCap(e.target.value)}
                      placeholder="Max Cap ₹"
                      disabled={cpnType !== 'percent'}
                      className="h-9 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs tabular-nums disabled:opacity-40"
                    />
                    <button
                      type="submit"
                      className="h-9 px-3 rounded-lg bg-[#3E2723] text-[#FACC15] text-xs font-bold"
                    >
                      + Create
                    </button>
                  </form>

                  <div className="space-y-2">
                    {(storeSettings.coupons || []).map((c) => (
                      <div
                        key={c.id || c.code}
                        className="p-3 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] flex flex-wrap items-center justify-between gap-2"
                      >
                        <div>
                          <span className="font-display font-bold text-sm text-[#231713]">
                            {c.code}
                          </span>
                          <span className="text-xs text-[#795548] ml-2">
                            {c.label} · Min {formatINR(c.minOrder)}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleToggleCoupon(c.code)}
                            className={`h-8 px-2.5 rounded-lg text-xs font-bold border ${
                              c.enabled !== false
                                ? 'bg-emerald-50 text-[#15803D] border-emerald-200'
                                : 'bg-slate-100 text-slate-600 border-slate-300'
                            }`}
                          >
                            {c.enabled !== false ? 'Active' : 'Disabled'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteCoupon(c.code)}
                            className="w-8 h-8 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 flex items-center justify-center"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 5: SEARCH ANALYTICS, STORE THEME & MASTER FEATURE CONTROLS */}
            {activeTab === 'analytics' && (
              <div className="space-y-6">
                {/* Security PIN Manager Card (Top of Admin Settings — Live Firestore `settings/security`) */}
                <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-[#FFF1F7] via-white to-[#FFF7ED] border-2 border-[#F43397]/30 shadow-xs space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-display font-extrabold text-sm sm:text-base text-[#831843] flex items-center gap-2">
                        <Lock className="w-4 h-4 text-[#F43397] shrink-0" />
                        <span>🔐 Admin और Delivery PIN बदलें (Security PIN Manager)</span>
                      </h3>
                      <p className="text-[11px] sm:text-xs text-[#6B7280] mt-0.5">
                        नया 6-अंकों का PIN तुरंत Firebase (<span className="font-mono">settings/security</span>) में सेव होकर सभी डिवाइस पर लाइव अपडेट हो जाता है।
                      </p>
                    </div>
                  </div>

                  {pinSuccessToast && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="p-3 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-extrabold flex items-center gap-2 shadow-sm"
                    >
                      <Check className="w-4 h-4 shrink-0" />
                      <span>{pinSuccessToast}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* 1) Change Owner Admin PIN */}
                    <form
                      onSubmit={(e) => void handleSaveNewAdminPin(e)}
                      className="p-4 rounded-xl bg-white border border-pink-200 space-y-3 shadow-2xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-display font-extrabold text-xs sm:text-sm text-[#831843]">
                          1) Owner Admin PIN बदलें
                        </p>
                        <span className="px-2 py-0.5 rounded-full bg-pink-50 border border-pink-200 text-[10px] font-bold text-[#9D174D]">
                          ?mode=admin
                        </span>
                      </div>

                      {/* Masked Server-Protected Admin PIN Status */}
                      <div className="p-2.5 rounded-lg bg-pink-50/70 border border-pink-100 flex items-center justify-between gap-2">
                        <div>
                          <p className="text-[10px] font-bold text-[#9D174D] uppercase tracking-wide">
                            वर्तमान Admin PIN (Server-Protected)
                          </p>
                          <p className="font-mono font-extrabold text-sm text-[#231713] tracking-[0.25em] tabular-nums mt-0.5">
                            ••••••
                          </p>
                        </div>
                        <span className="px-2 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                          {authStatus?.adminEnvManaged
                            ? 'Env Managed'
                            : 'Hashed on Server'}
                        </span>
                      </div>

                      <div className="space-y-2">
                        <div>
                          <label className="block text-[11px] font-bold text-[#5D4037] mb-1">
                            नया 6-अंकों का Admin PIN
                          </label>
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={6}
                            value={newAdminPin}
                            onChange={(e) => {
                              setNewAdminPin(
                                e.target.value.replace(/\D/g, '').slice(0, 6)
                              );
                              setAdminPinError('');
                            }}
                            placeholder="6 अंक दर्ज करें (0-9)"
                            className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-mono font-bold tracking-[0.25em] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#F43397]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-bold text-[#5D4037] mb-1">
                            Confirm नया Admin PIN
                          </label>
                          <input
                            type="password"
                            inputMode="numeric"
                            maxLength={6}
                            value={confirmAdminPin}
                            onChange={(e) => {
                              setConfirmAdminPin(
                                e.target.value.replace(/\D/g, '').slice(0, 6)
                              );
                              setAdminPinError('');
                            }}
                            placeholder="दोबारा 6 अंक दर्ज करें"
                            className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-mono font-bold tracking-[0.25em] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#F43397]"
                          />
                        </div>
                      </div>

                      {adminPinError && (
                        <p className="text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                          {adminPinError}
                        </p>
                      )}

                      <button
                        type="submit"
                        disabled={savingAdminPin}
                        className="w-full min-h-[42px] px-4 rounded-xl bg-gradient-to-r from-[#BE185D] to-[#F43397] hover:opacity-95 disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
                      >
                        <Lock className="w-4 h-4 shrink-0" />
                        <span>
                          {savingAdminPin
                            ? 'सेव हो रहा है...'
                            : 'Admin PIN सेव करें'}
                        </span>
                      </button>
                    </form>

                    {/* 1A) Customer Block Control & ऑटो-सुरक्षा अलर्ट Security Center */}
                    <AdminCustomerControlCard
                      storeSettings={storeSettings}
                      orders={orders}
                      onUpdateStoreSettings={onUpdateStoreSettings}
                      onStatusChanged={() => {
                        void fetchServerAuthStatus().then(setAuthStatus);
                      }}
                    />

                    {/* 1B) Sellers Smart KYC & Management right above Delivery Staff */}
                    <div className="p-3.5 sm:p-4 rounded-xl bg-white border-2 border-teal-200">
                      <AdminSellersTab
                        products={products}
                        orders={orders}
                        storeSettings={storeSettings}
                        sellerKycApplications={sellerKycApplications}
                        onUpdateLocalSellerKycStatus={
                          onUpdateLocalSellerKycStatus
                        }
                        onUpdateStoreSettings={onUpdateStoreSettings}
                        onUpdateProduct={onUpdateProduct}
                        onDeleteProduct={onDeleteProduct}
                        onPendingCountChange={setSyncedSellerPendingCount}
                      />
                    </div>

                    {/* 2) Owner Master Control: Delivery Boy PIN, Rider KYC Queue & Access Lock */}
                    <DeliveryPinControlCard
                      storeSettings={storeSettings}
                      onUpdateStoreSettings={onUpdateStoreSettings}
                      deliveryKycApplications={deliveryKycApplications}
                      onUpdateLocalDeliveryKycStatus={
                        onUpdateLocalDeliveryKycStatus
                      }
                      onStatusChanged={() => {
                        void fetchServerAuthStatus().then(setAuthStatus);
                      }}
                    />
                  </div>
                </div>

                {/* Feature 14: Search Analytics Log */}
                <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display font-bold text-sm text-[#231713] flex items-center gap-1.5">
                      <BarChart3 className="w-4 h-4 text-[#5D4037]" />
                      <span>Customer Search Analytics Log</span>
                    </h3>
                    <div className="flex items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-xs font-bold text-[#3E2723]">
                        <input
                          type="checkbox"
                          checked={settingsDraft.featureFlags.searchAnalytics}
                          onChange={() => toggleFlag('searchAnalytics')}
                          className="w-4 h-4 accent-[#3E2723]"
                        />
                        <span>Track Searches</span>
                      </label>
                      <button
                        type="button"
                        onClick={onClearSearchAnalytics}
                        className="h-8 px-2.5 rounded-lg border border-[#D6C9BC] bg-[#FFFDF9] text-xs font-bold text-red-700 inline-flex items-center gap-1"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset Log</span>
                      </button>
                    </div>
                  </div>

                  {sortedSearches.length === 0 ? (
                    <p className="text-xs text-[#795548]">
                      No customer search terms recorded yet. Searches appear
                      here live as shoppers search your store.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {sortedSearches.slice(0, 20).map((entry) => (
                        <div
                          key={entry.term}
                          className="px-3 py-1.5 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] text-xs font-semibold text-[#231713] flex items-center gap-2 tabular-nums"
                        >
                          <span>“{entry.term}”</span>
                          <span className="px-1.5 py-0.5 rounded bg-[#3E2723] text-[#FACC15] text-[10px] font-bold">
                            {entry.count}×
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Feature 16: Store Theme, Look, Festival Banner & Branding */}
                <form
                  onSubmit={handleSaveThemeAndSettings}
                  className="space-y-5"
                >
                  <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-4">
                    <h3 className="font-display font-bold text-sm text-[#231713]">
                      Store Theme, Festival Banner &amp; Shop Identity
                    </h3>

                    {/* AI Autopilot Order Auto-Archive Setting (3 / 7 / 15 Days) */}
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-extrabold text-emerald-950">
                          🤖 पूर्ण / रद्द ऑर्डर ऑटो-आर्काइव
                        </p>
                        <p className="text-[11px] text-emerald-800">
                          Automatically archive Delivered &amp; Cancelled orders older than the selected days.
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {([3, 7, 15] as const).map((days) => {
                          const selected =
                            (settingsDraft.autoArchiveDays || 7) === days;
                          return (
                            <button
                              key={days}
                              type="button"
                              onClick={() => {
                                const next: StoreSettings = {
                                  ...settingsDraft,
                                  autoArchiveDays: days,
                                };
                                commitSettings(next);
                              }}
                              className={`min-h-[36px] px-3 rounded-lg text-xs font-extrabold cursor-pointer touch-manipulation ${
                                selected
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-white border border-emerald-300 text-emerald-900'
                              }`}
                            >
                              {days} Days
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Screen Theme Selector (Deep Dark Pink default + full manual override) */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {(
                        [
                          {
                            id: 'deep-pink',
                            label: 'Deep Dark Pink',
                            swatch: 'bg-[#D81B60]',
                          },
                          {
                            id: 'royal-berry',
                            label: 'Royal Berry',
                            swatch: 'bg-[#AD1457]',
                          },
                          {
                            id: 'midnight-dark',
                            label: 'Midnight Dark',
                            swatch: 'bg-[#0F172A]',
                          },
                          {
                            id: 'wood-luxury',
                            label: 'Espresso Wood',
                            swatch: 'bg-[#3E2723]',
                          },
                        ] as {
                          id: ScreenThemePalette;
                          label: string;
                          swatch: string;
                        }[]
                      ).map((t) => {
                        const activePalette =
                          settingsDraft.screenThemePalette || 'deep-pink';
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => {
                              const next: StoreSettings = {
                                ...settingsDraft,
                                screenThemePalette: t.id,
                                themeMode:
                                  t.id === 'midnight-dark' ? 'dark' : 'wood',
                              };
                              commitSettings(next);
                            }}
                            className={`p-3 rounded-xl border text-left flex items-center gap-2.5 transition-colors cursor-pointer ${
                              activePalette === t.id
                                ? 'border-[#D81B60] bg-[#FFF5F8] ring-2 ring-[#D81B60]'
                                : 'border-slate-200 bg-white hover:bg-slate-50'
                            }`}
                          >
                            <span
                              className={`w-6 h-6 rounded-full shrink-0 border border-black/15 ${t.swatch}`}
                            />
                            <span className="text-xs sm:text-sm font-bold text-slate-900">
                              {t.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Shop Name & Custom Logo */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Shop Name
                        </label>
                        <input
                          type="text"
                          value={settingsDraft.shopName}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              shopName: e.target.value,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-semibold"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Shop Logo (Optional, &lt;150KB)
                        </label>
                        <div className="flex gap-2">
                          <label className="flex-1 h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#3E2723] text-[#3E2723] text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer">
                            <ImagePlus className="w-4 h-4" />
                            <span>
                              {settingsDraft.shopLogoUrl
                                ? 'Change Logo'
                                : 'Upload & Crop Logo'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) {
                                  setCropTask({
                                    file: f,
                                    target: 'logo',
                                    aspect: '1:1',
                                  });
                                }
                                e.target.value = '';
                              }}
                            />
                          </label>
                          {settingsDraft.shopLogoUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  shopLogoUrl: '',
                                }))
                              }
                              className="h-10 px-3 rounded-lg border border-red-200 text-red-700 text-xs font-bold"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Festival Banner Strip */}
                    <div className="space-y-2 pt-2 border-t border-[#E7DFD6]">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#3E2723]">
                          Festival Offer Banner Strip
                        </span>
                        <label className="inline-flex items-center gap-1.5 text-xs font-bold text-[#3E2723]">
                          <input
                            type="checkbox"
                            checked={settingsDraft.featureFlags.festivalBanner}
                            onChange={() => toggleFlag('festivalBanner')}
                            className="w-4 h-4 accent-[#3E2723]"
                          />
                          <span>Festival Banner ON</span>
                        </label>
                      </div>
                      <input
                        type="text"
                        value={settingsDraft.festivalBannerText}
                        onChange={(e) =>
                          setSettingsDraft((prev) => ({
                            ...prev,
                            festivalBannerText: e.target.value,
                          }))
                        }
                        className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {FESTIVAL_BANNER_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              setSettingsDraft((prev) => ({
                                ...prev,
                                festivalBannerText: preset,
                              }))
                            }
                            className="px-2 py-1 rounded bg-[#FFFDF9] border border-[#D6C9BC] text-[11px] font-medium text-[#5D4037]"
                          >
                            {preset.split('—')[0]}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Master Feature Toggles (ON/OFF Switches for All Store Features 1-28) */}
                  <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                    <h3 className="font-display font-bold text-sm text-[#231713]">
                      Master Feature Controls (Toggle ON / OFF)
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {(
                        [
                          { key: 'colorWiseGallery', label: 'Color-Wise Photo Gallery' },
                          { key: 'productVideoPlayer', label: 'Product Video Player' },
                          { key: 'specificationsTable', label: 'Specifications Table' },
                          { key: 'lowStockWarning', label: 'Low Stock Warnings' },
                          { key: 'heroSlider', label: 'Hero Banner Slider' },
                          { key: 'couponsEnabled', label: 'Coupon Codes in Cart' },
                          { key: 'searchAnalytics', label: 'Search Analytics Log' },
                          { key: 'festivalBanner', label: 'Festival Banner Strip' },
                          { key: 'smartSearchSuggestions', label: 'Smart Search Suggestions' },
                          { key: 'voiceSearch', label: 'Voice Search Mic Button' },
                          { key: 'multiFilterSystem', label: 'Multi-Filter System' },
                          { key: 'recentlyViewed', label: 'Recently Viewed Row' },
                          { key: 'similarProducts', label: 'Similar Products Section' },
                          { key: 'frequentlyBoughtTogether', label: 'Frequently Bought Together' },
                          { key: 'wishlistEnabled', label: 'Wishlist (Heart Icon)' },
                          { key: 'dealOfTheDay', label: 'Deal of the Day Timer' },
                          { key: 'productBadges', label: 'Bestseller & Hot Deal Tags' },
                          { key: 'sizeGuidePopup', label: 'Size Guide Chart Popup' },
                          { key: 'whatsappShareCard', label: 'WhatsApp Product Share' },
                          { key: 'pincodeChecker', label: 'Pincode Delivery Checker' },
                          { key: 'directUpiApps', label: 'Direct UPI App Buttons' },
                          { key: 'paymentProofUpload', label: 'Payment Proof Upload' },
                          { key: 'orderCancellation', label: 'Order Cancellation (Pre-Pack)' },
                          { key: 'replacementRequests', label: 'Replacement Requests' },
                          { key: 'photoReviews', label: 'Star & Photo Reviews' },
                          { key: 'customerQA', label: 'Customer Q&A Section' },
                          { key: 'customerHelpButtons', label: 'Call & WhatsApp Help' },
                          { key: 'invoiceDownload', label: 'Digital Bill / Invoice' },
                          { key: 'pwaInstallPrompt', label: 'PWA Install App Button' },
                        ] as { key: keyof FeatureFlags; label: string }[]
                      ).map((item) => (
                        <label
                          key={item.key}
                          className="p-2.5 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] flex items-center justify-between gap-2 cursor-pointer text-xs font-semibold text-[#231713]"
                        >
                          <span>{item.label}</span>
                          <input
                            type="checkbox"
                            checked={settingsDraft.featureFlags[item.key]}
                            onChange={() => toggleFlag(item.key)}
                            className="w-4 h-4 accent-[#3E2723]"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Feature 25: Deal of the Day Countdown & Items Controller */}
                  <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display font-bold text-sm text-[#231713]">
                        Deal of the Day &amp; Live Countdown Timer
                      </h3>
                      <label className="inline-flex items-center gap-1.5 text-xs font-bold text-[#3E2723]">
                        <input
                          type="checkbox"
                          checked={settingsDraft.dealOfTheDay.enabled}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              dealOfTheDay: {
                                ...prev.dealOfTheDay,
                                enabled: e.target.checked,
                              },
                            }))
                          }
                          className="w-4 h-4 accent-[#3E2723]"
                        />
                        <span>Deal Active</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Section Title
                        </label>
                        <input
                          type="text"
                          value={settingsDraft.dealOfTheDay.title}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              dealOfTheDay: {
                                ...prev.dealOfTheDay,
                                title: e.target.value,
                              },
                            }))
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Countdown End Date &amp; Time
                        </label>
                        <input
                          type="datetime-local"
                          value={toLocalDateTimeInputValue(
                            settingsDraft.dealOfTheDay.endTimeIso
                          )}
                          onChange={(e) => {
                            const dt = new Date(e.target.value);
                            if (!Number.isNaN(dt.getTime())) {
                              setSettingsDraft((prev) => ({
                                ...prev,
                                dealOfTheDay: {
                                  ...prev.dealOfTheDay,
                                  endTimeIso: dt.toISOString(),
                                },
                              }));
                            }
                          }}
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {[12, 24, 48, 72].map((hrs) => (
                        <button
                          key={hrs}
                          type="button"
                          onClick={() =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              dealOfTheDay: {
                                ...prev.dealOfTheDay,
                                endTimeIso: new Date(
                                  Date.now() + hrs * 3600 * 1000
                                ).toISOString(),
                              },
                            }))
                          }
                          className="h-7 px-2.5 rounded-md bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-bold text-[#3E2723]"
                        >
                          Reset +{hrs}h
                        </button>
                      ))}
                    </div>

                    <div>
                      <p className="text-xs font-semibold text-[#5D4037] mb-1.5">
                        Select Deal Products (
                        {settingsDraft.dealOfTheDay.productIds.length} selected):
                      </p>
                      <div className="max-h-40 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-2 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6]">
                        {products.map((p) => {
                          const checked =
                            settingsDraft.dealOfTheDay.productIds.includes(p.id);
                          return (
                            <label
                              key={p.id}
                              className="flex items-center gap-2 text-xs p-1.5 rounded hover:bg-[#F7F3EE] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSettingsDraft((prev) => {
                                    const ids = prev.dealOfTheDay.productIds;
                                    const nextIds = ids.includes(p.id)
                                      ? ids.filter((id) => id !== p.id)
                                      : [...ids, p.id];
                                    return {
                                      ...prev,
                                      dealOfTheDay: {
                                        ...prev.dealOfTheDay,
                                        productIds: nextIds,
                                      },
                                    };
                                  })
                                }
                                className="w-3.5 h-3.5 accent-[#3E2723] shrink-0"
                              />
                              <span className="truncate flex-1 font-medium text-[#231713]">
                                {p.title}
                              </span>
                              <span className="font-bold text-[#15803D] shrink-0">
                                {formatINR(p.price)}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Features 19 & 20: Multi-Filter Options & Default Store Sort */}
                  <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                    <h3 className="font-display font-bold text-sm text-[#231713]">
                      Multi-Filter Options &amp; Default Sorting
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Default Catalog Sort
                        </label>
                        <select
                          value={settingsDraft.defaultSort}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              defaultSort: e.target.value as SortOption,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-medium"
                        >
                          <option value="popular">Popular</option>
                          <option value="bestsellers">Bestsellers First</option>
                          <option value="newest">Newest First</option>
                          <option value="price-asc">Price: Low to High</option>
                          <option value="price-desc">Price: High to Low</option>
                          <option value="discount">Biggest Discount</option>
                          <option value="rating">Customer Rating</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Max Price Filter Cap (₹)
                        </label>
                        <input
                          type="number"
                          min={500}
                          step={500}
                          value={settingsDraft.filterConfig.maxPriceCap}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              filterConfig: {
                                ...prev.filterConfig,
                                maxPriceCap: Math.max(
                                  500,
                                  Number(e.target.value) || 5000
                                ),
                              },
                            }))
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm tabular-nums"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(
                        [
                          { key: 'showColorFilter', label: 'Color Filter' },
                          { key: 'showSizeFilter', label: 'Size Filter' },
                          { key: 'showPriceFilter', label: 'Price Filter' },
                          { key: 'showDiscountFilter', label: 'Discount % Filter' },
                        ] as const
                      ).map((flt) => (
                        <label
                          key={flt.key}
                          className="p-2.5 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] flex items-center justify-between text-xs font-semibold cursor-pointer"
                        >
                          <span>{flt.label}</span>
                          <input
                            type="checkbox"
                            checked={settingsDraft.filterConfig[flt.key]}
                            onChange={(e) =>
                              setSettingsDraft((prev) => ({
                                ...prev,
                                filterConfig: {
                                  ...prev.filterConfig,
                                  [flt.key]: e.target.checked,
                                },
                              }))
                            }
                            className="w-4 h-4 accent-[#3E2723]"
                          />
                        </label>
                      ))}
                    </div>
                  </div>

                  {/* Feature 27: Admin-Editable Size Guide Chart */}
                  <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display font-bold text-sm text-[#231713]">
                        Size Guide Chart (Inches — Auto-Converts to CM)
                      </h3>
                      <button
                        type="button"
                        onClick={() =>
                          setSettingsDraft((prev) => ({
                            ...prev,
                            sizeGuideRows: [
                              ...(prev.sizeGuideRows || []),
                              {
                                size: '3XL',
                                chestIn: '46–48',
                                lengthIn: '32',
                                waistIn: '38–40',
                              },
                            ],
                          }))
                        }
                        className="h-8 px-2.5 rounded-lg bg-[#3E2723] text-[#FFFDF9] text-xs font-bold inline-flex items-center gap-1"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Row</span>
                      </button>
                    </div>

                    <div className="space-y-2">
                      {(settingsDraft.sizeGuideRows || []).map(
                        (row: SizeChartRow, idx: number) => (
                          <div
                            key={idx}
                            className="grid grid-cols-12 gap-1.5 items-center"
                          >
                            <input
                              type="text"
                              value={row.size}
                              placeholder="Size"
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  sizeGuideRows: prev.sizeGuideRows.map(
                                    (r, i) =>
                                      i === idx
                                        ? { ...r, size: e.target.value }
                                        : r
                                  ),
                                }))
                              }
                              className="col-span-2 h-9 px-2 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-bold"
                            />
                            <input
                              type="text"
                              value={row.chestIn}
                              placeholder="Chest (in)"
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  sizeGuideRows: prev.sizeGuideRows.map(
                                    (r, i) =>
                                      i === idx
                                        ? { ...r, chestIn: e.target.value }
                                        : r
                                  ),
                                }))
                              }
                              className="col-span-3 h-9 px-2 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                            />
                            <input
                              type="text"
                              value={row.lengthIn}
                              placeholder="Length (in)"
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  sizeGuideRows: prev.sizeGuideRows.map(
                                    (r, i) =>
                                      i === idx
                                        ? { ...r, lengthIn: e.target.value }
                                        : r
                                  ),
                                }))
                              }
                              className="col-span-3 h-9 px-2 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                            />
                            <input
                              type="text"
                              value={row.waistIn}
                              placeholder="Waist (in)"
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  sizeGuideRows: prev.sizeGuideRows.map(
                                    (r, i) =>
                                      i === idx
                                        ? { ...r, waistIn: e.target.value }
                                        : r
                                  ),
                                }))
                              }
                              className="col-span-3 h-9 px-2 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  sizeGuideRows: prev.sizeGuideRows.filter(
                                    (_, i) => i !== idx
                                  ),
                                }))
                              }
                              aria-label="Remove size chart row"
                              className="col-span-1 h-9 rounded-lg border border-red-200 text-red-700 flex items-center justify-center"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )
                      )}
                    </div>

                    <input
                      type="text"
                      value={settingsDraft.sizeGuideNote}
                      onChange={(e) =>
                        setSettingsDraft((prev) => ({
                          ...prev,
                          sizeGuideNote: e.target.value,
                        }))
                      }
                      placeholder="Size guide note for customers..."
                      className="w-full h-9 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                    />
                  </div>

                  {/* Feature 28: Direct WhatsApp Product Share Message Template */}
                  <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-2">
                    <h3 className="font-display font-bold text-sm text-[#231713]">
                      WhatsApp Product Share Card Message
                    </h3>
                    <p className="text-[11px] text-[#795548]">
                      Available placeholders: {'{title}'}, {'{price}'},{' '}
                      {'{mrp}'}, {'{discount}'}, {'{shopName}'}, {'{photoUrl}'},{' '}
                      {'{storeUrl}'}
                    </p>
                    <textarea
                      rows={3}
                      value={settingsDraft.whatsappShareTemplate}
                      onChange={(e) =>
                        setSettingsDraft((prev) => ({
                          ...prev,
                          whatsappShareTemplate: e.target.value,
                        }))
                      }
                      className="w-full p-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-mono"
                    />
                  </div>

                  {/* Payment, Delivery & Return Policy Controls */}
                  <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-4">
                    <h3 className="font-display font-bold text-sm text-[#231713]">
                      Payment, Delivery &amp; Return Policy
                    </h3>

                    <div className="grid grid-cols-2 gap-3">
                      <label className="p-3 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] flex items-center justify-between cursor-pointer text-xs sm:text-sm font-semibold">
                        <span>Cash on Delivery (COD)</span>
                        <input
                          type="checkbox"
                          checked={settingsDraft.codEnabled}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              codEnabled: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-[#3E2723]"
                        />
                      </label>
                      <label className="p-3 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] flex items-center justify-between cursor-pointer text-xs sm:text-sm font-semibold">
                        <span>UPI Online Payment</span>
                        <input
                          type="checkbox"
                          checked={settingsDraft.upiEnabled}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              upiEnabled: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-[#3E2723]"
                        />
                      </label>
                    </div>

                    {/* 1-Tap Storewide Free Delivery Switch */}
                    <div
                      className={`p-3 rounded-xl border-2 flex items-center justify-between gap-3 ${
                        settingsDraft.allDeliveryFree
                          ? 'bg-emerald-50 border-emerald-400'
                          : 'bg-pink-50/40 border-[#D81B60]/25'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-extrabold text-slate-900">
                          पूरे स्टोर पर फ़्री डिलीवरी चालू करें (Make All Delivery Free ₹0)
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          {settingsDraft.allDeliveryFree
                            ? 'ON — सभी ऑर्डर पर डिलीवरी चार्ज ₹0 (FREE) लागू है।'
                            : 'OFF — नीचे दिए गए Delivery Charge और Free Delivery Above ₹ नियम लागू होंगे।'}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={Boolean(settingsDraft.allDeliveryFree)}
                        onClick={() => {
                          const nextVal = !settingsDraft.allDeliveryFree;
                          setSettingsDraft((prev) => ({
                            ...prev,
                            allDeliveryFree: nextVal,
                          }));
                          commitSettings({
                            ...storeSettings,
                            ...settingsDraft,
                            allDeliveryFree: nextVal,
                            telegramBotToken: '',
                          });
                        }}
                        className={`relative inline-flex h-7 w-13 shrink-0 items-center rounded-full transition-colors cursor-pointer touch-manipulation ${
                          settingsDraft.allDeliveryFree
                            ? 'bg-emerald-600'
                            : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                            settingsDraft.allDeliveryFree
                              ? 'translate-x-7'
                              : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    {/* 1-Tap Delivery OTP Security Switch */}
                    <div
                      className={`p-3 rounded-xl border-2 flex items-center justify-between gap-3 ${
                        settingsDraft.requireDeliveryOtp !== false
                          ? 'bg-emerald-50 border-emerald-400'
                          : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-extrabold text-slate-900">
                          🔐 डिलीवरी OTP अनिवार्य रखें (Require Delivery OTP)
                        </p>
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          {settingsDraft.requireDeliveryOtp !== false
                            ? 'ON — डिलीवरी बॉय को ग्राहक का 4-अंकों का OTP डाले बिना Delivered मार्क करने की अनुमति नहीं होगी।'
                            : 'OFF — डिलीवरी बॉय बिना OTP के सीधे Delivered मार्क कर सकता है।'}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={settingsDraft.requireDeliveryOtp !== false}
                        onClick={() => {
                          const nextVal =
                            settingsDraft.requireDeliveryOtp === false;
                          setSettingsDraft((prev) => ({
                            ...prev,
                            requireDeliveryOtp: nextVal,
                          }));
                          commitSettings({
                            ...storeSettings,
                            ...settingsDraft,
                            requireDeliveryOtp: nextVal,
                            telegramBotToken: '',
                          });
                        }}
                        className={`relative inline-flex h-7 w-13 shrink-0 items-center rounded-full transition-colors cursor-pointer touch-manipulation ${
                          settingsDraft.requireDeliveryOtp !== false
                            ? 'bg-emerald-600'
                            : 'bg-slate-300'
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
                            settingsDraft.requireDeliveryOtp !== false
                              ? 'translate-x-7'
                              : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          डिलीवरी चार्ज (Delivery Charge ₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={settingsDraft.deliveryFee}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              deliveryFee: Math.max(
                                0,
                                Number(e.target.value) || 0
                              ),
                            }))
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-bold tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          फ़्री डिलीवरी न्यूनतम ऑर्डर (Free Delivery Above ₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={settingsDraft.freeDeliveryThreshold}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              freeDeliveryThreshold: Math.max(
                                0,
                                Number(e.target.value) || 0
                              ),
                            }))
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-bold tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Minimum COD Order (₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={settingsDraft.codMinOrder || 0}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              codMinOrder: Math.max(
                                0,
                                Number(e.target.value) || 0
                              ),
                            }))
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Extra COD Fee (₹)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={settingsDraft.codFee || 0}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              codFee: Math.max(0, Number(e.target.value) || 0),
                            }))
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm tabular-nums"
                        />
                      </div>
                      <div className="sm:col-span-2 lg:col-span-4 p-3.5 rounded-xl bg-pink-50/70 border-2 border-[#D81B60]/25 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-xs sm:text-sm font-extrabold text-[#880E4F] flex items-center gap-1.5">
                              <PhoneCall className="w-4 h-4 text-[#D81B60]" />
                              <span>
                                मास्टर कॉन्टैक्ट व नंबर कंट्रोल (Master Contact &amp; Number Control)
                              </span>
                            </p>
                            <p className="text-[11px] text-slate-600 mt-0.5">
                              यहाँ बदले गए नंबर पूरे ऐप (Call, WhatsApp, Customer Care, Delivery Support व Email) में तुरंत लाइव अपडेट होते हैं।
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const primary10 = normalizeIndianPhone10(
                                settingsDraft.ownerCallNumber ||
                                  settingsDraft.supportPhone ||
                                  settingsDraft.whatsappNumber,
                                DEFAULT_OWNER_PHONE_10
                              );
                              const primary91 = normalizeIndianPhone91(
                                primary10,
                                '918077113919'
                              );
                              const displayCare =
                                formatIndianDisplayPhone(primary10);
                              const nextDraft: StoreSettings = {
                                ...settingsDraft,
                                ownerCallNumber: primary10,
                                whatsappNumber: primary91,
                                supportPhone: displayCare,
                                deliverySupportNumber: primary10,
                                telegramBotToken: '',
                              };
                              setSettingsDraft(nextDraft);
                              commitSettings({
                                ...storeSettings,
                                ...nextDraft,
                                telegramBotToken: '',
                              });
                              setSettingsSaved(true);
                              if (settingsSavedTimerRef.current) {
                                window.clearTimeout(
                                  settingsSavedTimerRef.current
                                );
                              }
                              settingsSavedTimerRef.current = window.setTimeout(
                                () => {
                                  setSettingsSaved(false);
                                  settingsSavedTimerRef.current = null;
                                },
                                2000
                              );
                            }}
                            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 border border-amber-400 text-amber-950 text-xs font-extrabold cursor-pointer touch-manipulation"
                          >
                            🔄 Apply Primary Number Everywhere
                          </button>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              Owner Call Number (Primary)
                            </label>
                            <input
                              type="tel"
                              inputMode="numeric"
                              value={
                                settingsDraft.ownerCallNumber ??
                                DEFAULT_OWNER_PHONE_10
                              }
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  ownerCallNumber: e.target.value,
                                }))
                              }
                              placeholder="8077113919"
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              WhatsApp Order Number (Default: {DEFAULT_OWNER_PHONE_10})
                            </label>
                            <input
                              type="tel"
                              inputMode="numeric"
                              value={settingsDraft.whatsappNumber}
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  whatsappNumber: e.target.value,
                                }))
                              }
                              placeholder="918077113919"
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              Customer Care Number
                            </label>
                            <input
                              type="tel"
                              inputMode="numeric"
                              value={settingsDraft.supportPhone}
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  supportPhone: e.target.value,
                                }))
                              }
                              placeholder="+91 80771 13919"
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              Delivery Support / Rider Number (Optional)
                            </label>
                            <input
                              type="tel"
                              inputMode="numeric"
                              value={settingsDraft.deliverySupportNumber || ''}
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  deliverySupportNumber: e.target.value,
                                }))
                              }
                              placeholder="Optional 10-digit mobile"
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              Owner Email (Order Receipts &amp; Support)
                            </label>
                            <input
                              type="email"
                              value={settingsDraft.ownerEmail ?? DEFAULT_OWNER_EMAIL}
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  ownerEmail: e.target.value,
                                }))
                              }
                              placeholder={DEFAULT_OWNER_EMAIL}
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                            />
                          </div>
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Store UPI ID
                        </label>
                        <input
                          type="text"
                          value={settingsDraft.upiId}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              upiId: e.target.value,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                        />
                      </div>
                      <div className="sm:col-span-2 p-3.5 rounded-xl bg-sky-50/70 border border-sky-200 space-y-3">
                        <div>
                          <p className="text-xs font-extrabold text-sky-950">
                            🔔 Universal Silent Alerts — Telegram Bot, EmailJS &amp; WhatsApp
                          </p>
                          <p className="text-[11px] text-sky-900/80 mt-0.5">
                            Automatically sends silent background Telegram &amp; EmailJS alerts on every New Order, Cancellation, Return/Refund, or Replacement without any 500 error.
                          </p>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              Telegram Bot Token (Server-Side Secret)
                            </label>
                            <input
                              type="password"
                              readOnly
                              value="••••••••••••••••"
                              aria-label="Telegram Bot Token managed via server environment"
                              className="w-full h-10 px-3 rounded-lg bg-slate-100 border border-[#D6C9BC] text-xs font-mono text-slate-600 cursor-not-allowed"
                            />
                            <p className="text-[10px] text-[#795548] mt-1">
                              Loaded strictly from server <code className="font-mono">process.env.TELEGRAM_BOT_TOKEN</code>
                            </p>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              Telegram Chat ID (Default: {DEFAULT_TELEGRAM_CHAT_ID})
                            </label>
                            <input
                              type="text"
                              value={
                                settingsDraft.telegramChatId ||
                                DEFAULT_TELEGRAM_CHAT_ID
                              }
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  telegramChatId: e.target.value,
                                }))
                              }
                              placeholder="8608376127"
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-mono"
                            />
                          </div>

                          <div className="sm:col-span-2">
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              Admin Gmail Address (Instant Mailto + EmailJS Destination)
                            </label>
                            <input
                              type="email"
                              value={
                                settingsDraft.ownerEmail ?? DEFAULT_OWNER_EMAIL
                              }
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  ownerEmail: e.target.value,
                                }))
                              }
                              placeholder="pankaj8077113919@gmail.com"
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              EmailJS Service ID (Auto Background Email)
                            </label>
                            <input
                              type="text"
                              value={
                                settingsDraft.emailjsServiceId ||
                                DEFAULT_EMAILJS_SERVICE_ID
                              }
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  emailjsServiceId: e.target.value,
                                }))
                              }
                              placeholder={DEFAULT_EMAILJS_SERVICE_ID}
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              EmailJS Template ID
                            </label>
                            <input
                              type="text"
                              value={
                                settingsDraft.emailjsTemplateId ||
                                DEFAULT_EMAILJS_TEMPLATE_ID
                              }
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  emailjsTemplateId: e.target.value,
                                }))
                              }
                              placeholder={DEFAULT_EMAILJS_TEMPLATE_ID}
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                              EmailJS Public Key (Masked)
                            </label>
                            <input
                              type="password"
                              value={
                                settingsDraft.emailjsPublicKey ||
                                DEFAULT_EMAILJS_PUBLIC_KEY
                              }
                              onChange={(e) =>
                                setSettingsDraft((prev) => ({
                                  ...prev,
                                  emailjsPublicKey: e.target.value,
                                }))
                              }
                              placeholder="••••••••••••"
                              className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-mono"
                            />
                          </div>
                          <div className="flex items-end">
                            <label className="flex items-center gap-2 text-xs font-bold text-[#3E2723] bg-white px-3 py-2.5 rounded-lg border border-[#D6C9BC] w-full cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(
                                  settingsDraft.autoTriggerAdminWhatsapp
                                )}
                                onChange={(e) =>
                                  setSettingsDraft((prev) => ({
                                    ...prev,
                                    autoTriggerAdminWhatsapp: e.target.checked,
                                  }))
                                }
                                className="w-4 h-4 accent-[#15803D]"
                              />
                              <span>
                                Highlight Instant WhatsApp Alert Button on Orders
                              </span>
                            </label>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            disabled={isTestingAlerts}
                            onClick={async () => {
                              setIsTestingAlerts(true);
                              setAlertTestStatus(null);
                              try {
                                const res = await sendUniversalOwnerAlerts(
                                  {
                                    id: `TEST_${Date.now()}`,
                                    eventType: 'new_order',
                                    ticketOrOrderId: '#ZVS-TEST',
                                    customerName: 'Test Customer',
                                    customerPhone: '9876543210',
                                    customerAddress: 'Kasganj, Uttar Pradesh',
                                    productDetails:
                                      '1. Test Alert Verification × 1 = ₹499',
                                    amount: 499,
                                    paymentMode: 'Cash on Delivery (COD)',
                                    source: 'admin',
                                    read: true,
                                    createdAt: new Date().toLocaleString('en-IN'),
                                    createdTimestamp: Date.now(),
                                  },
                                  settingsDraft
                                );
                                if (res.telegramSent || res.emailSent) {
                                  const okList = [
                                    res.telegramSent ? 'Telegram ✅' : '',
                                    res.emailSent ? 'EmailJS ✅' : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ');
                                  setAlertTestStatus(`Test sent: ${okList}`);
                                } else {
                                  setAlertTestStatus(
                                    'Save a valid Telegram Bot Token or EmailJS credentials first.'
                                  );
                                }
                              } finally {
                                setIsTestingAlerts(false);
                              }
                            }}
                            className="h-9 px-3.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <span>
                              {isTestingAlerts
                                ? 'Sending Test...'
                                : '✈️ Test Telegram & EmailJS Alert'}
                            </span>
                          </button>
                          <a
                            href={`mailto:${encodeURIComponent(settingsDraft.ownerEmail || DEFAULT_OWNER_EMAIL)}?subject=${encodeURIComponent('Test Alert — Pankaj Mega Mart')}&body=${encodeURIComponent('Your instant Gmail alert shortcut is active for Pankaj Mega Mart.')}`}
                            className="h-9 px-3 rounded-lg bg-white border border-sky-300 text-sky-900 text-xs font-bold inline-flex items-center gap-1.5"
                          >
                            <span>📧 Instant Gmail Alert</span>
                          </a>
                          {alertTestStatus && (
                            <span className="text-xs font-bold text-sky-950">
                              {alertTestStatus}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 3-in-1 Role Modes: Owner Admin App & Delivery Boy App Settings */}
                    <div className="p-3.5 rounded-xl bg-[#FFF8F1] border border-orange-200 space-y-3">
                      <div>
                        <p className="text-xs font-extrabold text-[#231713] flex items-center gap-1.5">
                          <Truck className="w-4 h-4 text-orange-600 shrink-0" />
                          <span>
                            3-in-1 App Role Modes (Owner Admin App &amp; Delivery Boy App)
                          </span>
                        </p>
                        <p className="text-[11px] text-[#795548] mt-0.5">
                          Delivery Boy को सिर्फ़ Delivery Orders दिखेंगे — Store Revenue, Settings या Products बिल्कुल नहीं दिखेंगे।
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="p-2.5 rounded-lg bg-white border border-orange-200 flex items-center justify-between gap-2">
                          <div>
                            <p className="text-[11px] font-bold text-[#5D4037]">
                              Delivery Boy PIN Status
                            </p>
                            <p className="font-mono font-extrabold text-sm tracking-[0.2em] text-[#231713] tabular-nums">
                              {authStatus?.deliveryConfigured ? '••••••' : 'Not Set'}
                            </p>
                            <p className="text-[10px] text-[#795548]">
                              Server-verified PIN — update above in Security PIN Manager
                            </p>
                          </div>
                          <span className="px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[10px] font-extrabold text-emerald-800">
                            Protected
                          </span>
                        </div>
                        <div className="flex flex-col justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleCopyRoleShortcut('admin')}
                            className="h-10 px-3 rounded-lg bg-[#BE185D] hover:bg-[#9D174D] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            {copiedAdminShortcut ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {copiedAdminShortcut
                                ? 'Admin App लिंक कॉपी हो गया ✅'
                                : '📲 Owner Admin App लिंक (?mode=admin)'}
                            </span>
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleCopyRoleShortcut('delivery')}
                          className="h-9 px-3 rounded-lg bg-white border border-orange-300 text-orange-950 hover:bg-orange-100 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {copiedDeliveryShortcut ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5 text-orange-600" />
                          )}
                          <span>
                            {copiedDeliveryShortcut
                              ? 'Delivery Boy लिंक कॉपी ✅'
                              : '🚚 Delivery Boy App लिंक कॉपी (?mode=delivery)'}
                          </span>
                        </button>
                        <a
                          href={`https://wa.me/?text=${encodeURIComponent(
                            `🚚 *Pankaj Mega Mart — Delivery Boy App*\n\nडिलीवरी ऐप खोलने के लिए इस लिंक पर क्लिक करें:\n${getRoleShortcutUrl('delivery')}\n\n🔐 कृपया स्टोर ओनर द्वारा दिया गया 6-अंकों का Delivery PIN दर्ज करें।\n\n(लिंक को Chrome में Add to Home Screen कर लें)`
                          )}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-9 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>WhatsApp पर Delivery Boy लिंक भेजें</span>
                        </a>
                      </div>
                    </div>

                    {/* Feature 33: Serviceable Pincodes & Delivery Days Manager */}
                    <div className="space-y-2.5 pt-3 border-t border-[#E7DFD6]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-[#231713]">
                            Serviceable Pincodes &amp; Delivery Days
                          </p>
                          <p className="text-[11px] text-[#795548]">
                            Configure exact cities, delivery days &amp; COD availability per pincode
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              serviceablePincodes: [
                                ...(prev.serviceablePincodes || []),
                                {
                                  pincode: '',
                                  city: '',
                                  deliveryDays: '3–4 days',
                                  codAvailable: true,
                                },
                              ],
                            }))
                          }
                          className="h-8 px-2.5 rounded-lg bg-[#3E2723] text-[#FFFDF9] text-xs font-bold inline-flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add Pincode</span>
                        </button>
                      </div>

                      <label className="p-2.5 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] flex items-center justify-between text-xs font-semibold cursor-pointer">
                        <span>
                          Restrict checkout strictly to listed pincodes only
                        </span>
                        <input
                          type="checkbox"
                          checked={Boolean(
                            settingsDraft.restrictToServiceablePincodes
                          )}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              restrictToServiceablePincodes: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-[#3E2723]"
                        />
                      </label>

                      <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                        {(settingsDraft.serviceablePincodes || []).map(
                          (entry: ServiceablePincode, idx: number) => (
                            <div
                              key={idx}
                              className="grid grid-cols-12 gap-1.5 items-center"
                            >
                              <input
                                type="text"
                                maxLength={6}
                                value={entry.pincode}
                                placeholder="PIN"
                                onChange={(e) =>
                                  setSettingsDraft((prev) => ({
                                    ...prev,
                                    serviceablePincodes:
                                      prev.serviceablePincodes.map((p, i) =>
                                        i === idx
                                          ? {
                                              ...p,
                                              pincode: e.target.value
                                                .replace(/\D/g, '')
                                                .slice(0, 6),
                                            }
                                          : p
                                      ),
                                  }))
                                }
                                className="col-span-3 h-9 px-2 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-bold tabular-nums"
                              />
                              <input
                                type="text"
                                value={entry.city}
                                placeholder="City, State"
                                onChange={(e) =>
                                  setSettingsDraft((prev) => ({
                                    ...prev,
                                    serviceablePincodes:
                                      prev.serviceablePincodes.map((p, i) =>
                                        i === idx
                                          ? { ...p, city: e.target.value }
                                          : p
                                      ),
                                  }))
                                }
                                className="col-span-4 h-9 px-2 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                              />
                              <input
                                type="text"
                                value={entry.deliveryDays}
                                placeholder="2–3 days"
                                onChange={(e) =>
                                  setSettingsDraft((prev) => ({
                                    ...prev,
                                    serviceablePincodes:
                                      prev.serviceablePincodes.map((p, i) =>
                                        i === idx
                                          ? {
                                              ...p,
                                              deliveryDays: e.target.value,
                                            }
                                          : p
                                      ),
                                  }))
                                }
                                className="col-span-2 h-9 px-2 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                              />
                              <label
                                title="COD available"
                                className="col-span-2 h-9 px-1.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] flex items-center justify-center gap-1 text-[11px] font-bold cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={entry.codAvailable !== false}
                                  onChange={(e) =>
                                    setSettingsDraft((prev) => ({
                                      ...prev,
                                      serviceablePincodes:
                                        prev.serviceablePincodes.map((p, i) =>
                                          i === idx
                                            ? {
                                                ...p,
                                                codAvailable: e.target.checked,
                                              }
                                            : p
                                        ),
                                    }))
                                  }
                                  className="w-3.5 h-3.5 accent-[#3E2723]"
                                />
                                <span>COD</span>
                              </label>
                              <button
                                type="button"
                                onClick={() =>
                                  setSettingsDraft((prev) => ({
                                    ...prev,
                                    serviceablePincodes:
                                      prev.serviceablePincodes.filter(
                                        (_, i) => i !== idx
                                      ),
                                  }))
                                }
                                aria-label="Remove pincode"
                                className="col-span-1 h-9 rounded-lg border border-red-200 text-red-700 flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )
                        )}
                      </div>
                    </div>

                    {/* Features 39, 42, 43, 49: Order ID Prefix, Digital Invoice & Support Info */}
                    <div className="space-y-3 pt-3 border-t border-[#E7DFD6]">
                      <p className="text-xs font-bold text-[#231713]">
                        Order ID Prefix, Digital Bill / Invoice &amp; Support Details
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                            Order ID Prefix (e.g. ZVS → #ZVS1024)
                          </label>
                          <input
                            type="text"
                            maxLength={8}
                            value={settingsDraft.orderIdPrefix || 'PMM'}
                            onChange={(e) =>
                              setSettingsDraft((prev) => ({
                                ...prev,
                                orderIdPrefix: e.target.value
                                  .toUpperCase()
                                  .replace(/[^A-Z0-9]/g, '')
                                  .slice(0, 8),
                              }))
                            }
                            className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-bold uppercase"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                            Direct Call Support Phone (Help Button &amp; Bill)
                          </label>
                          <input
                            type="text"
                            value={settingsDraft.supportPhone || ''}
                            onChange={(e) =>
                              setSettingsDraft((prev) => ({
                                ...prev,
                                supportPhone: e.target.value,
                              }))
                            }
                            placeholder="+91 80771 13919"
                            className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm tabular-nums"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Shop Address (Shown on Digital Invoice)
                        </label>
                        <input
                          type="text"
                          value={settingsDraft.shopAddress || ''}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              shopAddress: e.target.value,
                            }))
                          }
                          placeholder="Kasganj, Uttar Pradesh - 207123"
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                        />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                          <label className="text-xs font-bold text-[#5D4037]">
                            GSTIN Number (वैकल्पिक — यदि उपलब्ध हो)
                          </label>
                          <span className="text-[10px] font-extrabold text-indigo-800 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded">
                            {(settingsDraft.gstin || '').trim()
                              ? 'TAX INVOICE'
                              : 'RETAIL INVOICE / BILL OF SUPPLY'}
                          </span>
                        </div>
                        <input
                          type="text"
                          maxLength={15}
                          value={settingsDraft.gstin || ''}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              gstin: e.target.value
                                .toUpperCase()
                                .replace(/[^A-Z0-9]/g, '')
                                .slice(0, 15),
                            }))
                          }
                          placeholder="Leave blank if not GST registered, or enter 15-char GSTIN"
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm font-mono uppercase tracking-wider"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          Invoice Footer Note
                        </label>
                        <input
                          type="text"
                          value={settingsDraft.invoiceGstNote || ''}
                          onChange={(e) =>
                            setSettingsDraft((prev) => ({
                              ...prev,
                              invoiceGstNote: e.target.value,
                            }))
                          }
                          placeholder="Thank-you note printed on customer invoice"
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                        />
                      </div>
                    </div>

                    {/* Feature 44: Global Replacement & No-Replacement Policy Controller */}
                    <div className="space-y-3 pt-3 border-t border-[#E7DFD6]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-bold text-[#231713]">
                            Global Replacement / No-Replacement Policy Controller
                          </p>
                          <p className="text-[11px] text-[#795548]">
                            Toggle ON/OFF globally anytime (you can also override per
                            product inside Edit Product).
                          </p>
                        </div>
                        <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settingsDraft.replacementEnabled !== false}
                            onChange={(e) =>
                              setSettingsDraft((prev) => ({
                                ...prev,
                                replacementEnabled: e.target.checked,
                              }))
                            }
                            className="w-4 h-4 accent-[#3E2723]"
                          />
                          <span>
                            {settingsDraft.replacementEnabled !== false
                              ? 'Replacement ON'
                              : 'No Replacement (OFF)'}
                          </span>
                        </label>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                            Replacement Window (Days)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={60}
                            value={settingsDraft.replacementDays || 7}
                            onChange={(e) =>
                              setSettingsDraft((prev) => ({
                                ...prev,
                                replacementDays: Math.max(
                                  1,
                                  Number(e.target.value) || 7
                                ),
                              }))
                            }
                            className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm tabular-nums"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                            Active Policy Badge (use {'{days}'})
                          </label>
                          <input
                            type="text"
                            value={
                              settingsDraft.replacementLabelTemplate ||
                              '{days}-Day Easy Replacement'
                            }
                            onChange={(e) =>
                              setSettingsDraft((prev) => ({
                                ...prev,
                                replacementLabelTemplate: e.target.value,
                              }))
                            }
                            className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                            No-Replacement Custom Badge
                          </label>
                          <input
                            type="text"
                            value={
                              settingsDraft.noReplacementLabel ||
                              'No Replacement'
                            }
                            onChange={(e) =>
                              setSettingsDraft((prev) => ({
                                ...prev,
                                noReplacementLabel: e.target.value,
                              }))
                            }
                            className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5">
                        {RETURN_POLICY_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => {
                              const isNo = preset.toLowerCase().includes('no ');
                              const daysMatch = /(\d+)/.exec(preset);
                              setSettingsDraft((prev) => ({
                                ...prev,
                                replacementEnabled: !isNo,
                                replacementDays: daysMatch
                                  ? Number(daysMatch[1])
                                  : prev.replacementDays || 7,
                                replacementLabelTemplate: isNo
                                  ? prev.replacementLabelTemplate
                                  : preset.replace(/\d+/, '{days}'),
                                noReplacementLabel: isNo
                                  ? preset
                                  : prev.noReplacementLabel,
                                returnPolicy: preset,
                              }));
                            }}
                            className="h-8 px-3 rounded-lg text-xs font-semibold border bg-[#FFFDF9] text-[#5D4037] border-[#D6C9BC] hover:border-[#3E2723]"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Feature 43: Editable Order Cancellation Reasons */}
                    <div className="space-y-2 pt-3 border-t border-[#E7DFD6]">
                      <p className="text-xs font-bold text-[#231713]">
                        Customer Order Cancellation Reasons
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {(settingsDraft.cancellationReasons || []).map(
                          (reason, idx) => (
                            <span
                              key={`${reason}-${idx}`}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-medium text-[#3E2723]"
                            >
                              <span>{reason}</span>
                              <button
                                type="button"
                                onClick={() =>
                                  setSettingsDraft((prev) => ({
                                    ...prev,
                                    cancellationReasons: (
                                      prev.cancellationReasons || []
                                    ).filter((_, i) => i !== idx),
                                  }))
                                }
                                aria-label={`Remove reason ${reason}`}
                                className="text-red-600"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          )
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={newCancelReason}
                          onChange={(e) => setNewCancelReason(e.target.value)}
                          placeholder="Add new cancellation reason..."
                          className="flex-1 h-9 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const clean = newCancelReason.trim();
                            if (!clean) return;
                            setSettingsDraft((prev) => ({
                              ...prev,
                              cancellationReasons: [
                                ...(prev.cancellationReasons || []),
                                clean,
                              ],
                            }));
                            setNewCancelReason('');
                          }}
                          className="h-9 px-3 rounded-lg bg-[#3E2723] text-[#FFFDF9] text-xs font-bold"
                        >
                          + Add Reason
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      className="h-11 px-6 rounded-xl bg-[#3E2723] hover:bg-[#5D4037] text-[#FFFDF9] font-bold text-sm inline-flex items-center gap-2"
                    >
                      <Check className="w-4 h-4 text-[#FACC15]" />
                      <span>Save All Store Controls</span>
                    </button>
                    {settingsSaved && (
                      <span className="text-xs font-bold text-[#15803D]">
                        Saved &amp; synced to Firebase!
                      </span>
                    )}
                  </div>
                </form>
              </div>
            )}
            </div>
          </div>
        </div>
      )}

      {/* Full Multi-Angle / Color-Wise Product Editor Modal */}
      {editorOpen && (
        <AdminProductEditor
          initialProduct={editingProduct}
          allProducts={products}
          categories={storeSettings.categories}
          lowStockThreshold={storeSettings.lowStockThreshold}
          onCancel={() => setEditorOpen(false)}
          onSave={(savedProduct, isNew) => {
            if (isNew) {
              onAddProduct(savedProduct);
              if (storeSettings.aiAutopilotEnabled !== false) {
                const { banner, videoAd } =
                  buildPromoAssetsForProduct(savedProduct);
                if (storeSettings.aiAutoGenerateBannerOnAdd !== false) {
                  onUpdateHeroBanners([banner, ...heroBanners]);
                }
                if (
                  storeSettings.aiAutoGenerateVideoOnAdd !== false &&
                  onUpdateVideoAds
                ) {
                  onUpdateVideoAds([videoAd, ...videoAds]);
                }
              }
            } else {
              onUpdateProduct(savedProduct.id, savedProduct);
            }
            setEditorOpen(false);
          }}
        />
      )}

      {/* 1-Tap WhatsApp Promo Generator Modal */}
      {promoProduct && (
        <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-3 sm:p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-emerald-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="px-4 py-3 bg-gradient-to-r from-[#128C7E] to-[#25D366] text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <MessageCircle className="w-5 h-5 shrink-0" />
                <div className="min-w-0">
                  <p className="font-display font-extrabold text-sm truncate">
                    📲 WhatsApp प्रचार तैयार है (Create Promo)
                  </p>
                  <p className="text-[11px] text-emerald-50 truncate">
                    {promoProduct.title} · {formatINR(promoProduct.price)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPromoProduct(null)}
                aria-label="Close promo dialog"
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto">
              <div className="flex items-center gap-3 p-2.5 rounded-xl bg-emerald-50/60 border border-emerald-100">
                {(promoProduct.colors?.[0]?.photos?.[0]?.url ||
                  promoProduct.image) && (
                  <img
                    src={
                      promoProduct.colors?.[0]?.photos?.[0]?.url ||
                      promoProduct.image
                    }
                    alt={promoProduct.title}
                    className="w-14 h-14 rounded-xl object-cover border border-emerald-200 shrink-0 bg-white"
                    loading="lazy"
                    decoding="async"
                  />
                )}
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-gray-900 truncate">
                    {promoProduct.title}
                  </p>
                  <p className="text-xs font-bold text-emerald-700 tabular-nums">
                    {formatINR(promoProduct.price)}{' '}
                    <span className="line-through text-gray-400 font-normal">
                      {formatINR(promoProduct.mrp)}
                    </span>{' '}
                    · {promoProduct.discountPercent}% OFF
                  </p>
                  <p className="text-[11px] text-gray-500">
                    सीधा प्रोडक्ट लिंक व Free Delivery जानकारी शामिल है
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">
                  प्रचार संदेश (चाहें तो एडिट करें):
                </label>
                <textarea
                  rows={10}
                  value={promoDraftText}
                  onChange={(e) => setPromoDraftText(e.target.value)}
                  className="w-full p-3 rounded-xl border border-gray-200 bg-gray-50 text-xs text-gray-900 leading-relaxed focus:outline-none focus:ring-2 focus:ring-[#25D366]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={buildWhatsAppPromoUrl(promoDraftText)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#25D366] hover:bg-[#1ebe5d] text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>📲 WhatsApp पर भेजें</span>
                </a>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(promoDraftText);
                    } catch {
                      // Ignore clipboard restrictions
                    }
                    setCopiedPromoModal(true);
                    window.setTimeout(() => setCopiedPromoModal(false), 2000);
                  }}
                  className="min-h-[46px] px-4 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-900 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedPromoModal ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-600" />
                      <span>कॉपी हुआ!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Built-in Cropper for Shop Logo (<150KB) */}
      <ImageCropperModal
        file={cropTask?.file || null}
        defaultAspect={cropTask?.aspect || '1:1'}
        title="Crop Shop Logo (<150KB)"
        onCancel={() => setCropTask(null)}
        onConfirm={({ dataUrl }) => {
          if (cropTask?.target === 'logo') {
            setSettingsDraft((prev) => ({ ...prev, shopLogoUrl: dataUrl }));
          }
          setCropTask(null);
        }}
      />
      {/* Full-Screen Branded WebRTC Voice Call Overlay (Hides Owner's Personal Number) */}
      {activeCallOrder && (
        <BrandedVoiceCallModal
          mode="outgoing"
          callerRole="owner"
          order={activeCallOrder}
          storeSettings={storeSettings}
          onClose={() => setActiveCallOrder(null)}
        />
      )}

      {/* Floating Green PIN Saved Confirmation Toast */}
      {pinSuccessToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-3 rounded-2xl bg-emerald-600 text-white text-xs sm:text-sm font-extrabold shadow-2xl border border-emerald-400 flex items-center gap-2 max-w-[92vw]"
        >
          <Check className="w-4 h-4 shrink-0" />
          <span>{pinSuccessToast}</span>
        </div>
      )}

      {/* Fullscreen Customer Return Proof Photo Lightbox */}
      {zoomedReturnPhotoUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Inspect Customer Return Photo"
          className="fixed inset-0 z-[100] bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setZoomedReturnPhotoUrl(null)}
        >
          <div
            className="relative max-w-2xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-extrabold">
                📸 ग्राहक द्वारा अपलोड की गई वापसी फ़ोटो (Return Photo Proof)
              </span>
              <button
                type="button"
                onClick={() => setZoomedReturnPhotoUrl(null)}
                className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-100 flex items-center justify-center max-h-[75vh]">
              <img
                src={zoomedReturnPhotoUrl}
                alt="Customer Return Photo Full Size"
                className="max-h-[70vh] w-auto object-contain rounded-lg"
                loading="lazy"
                decoding="async"
              />
            </div>
          </div>
        </div>
      )}

      {/* Master AI Daily Report & 24/7 Unified Command Inbox Modal */}
      {masterReportModalOpen !== 'closed' && (
        <MasterAiReportModal
          isOpen={true}
          initialSection={masterReportModalOpen}
          onClose={() => setMasterReportModalOpen('closed')}
          orders={orders}
          complaints={complaints}
          products={products}
          storeSettings={storeSettings}
          deliveryKycApplications={deliveryKycApplications}
          masterLogs={masterLogs}
          isRunningCycle={isRunningMasterCycle}
          onRunMasterCycleNow={() => onRunMasterCycleNow?.()}
          onUpdateComplaint={onUpdateComplaint}
          onUpdateOrderTrackingNote={onUpdateOrderTrackingNote}
          onAssignOrderRider={onAssignOrderRider}
          onResolveSecurityFlag={onResolveSecurityFlag}
          onJumpToOrder={(_oid) => {
            setStatusFilter('All');
            setActiveTab('orders');
          }}
          onAppendMasterLogs={onAppendMasterLogs}
        />
      )}
      {headerInspectedSeller && (
        <div className="fixed inset-0 z-[120] bg-[#F0FDFA] overflow-y-auto">
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center bg-[#F0FDFA] p-6 text-center">
                <div className="space-y-2">
                  <RefreshCw className="w-7 h-7 animate-spin text-[#0F766E] mx-auto" />
                  <p className="text-sm font-extrabold text-slate-800">
                    दुकान पैनल लोड हो रहा है ({headerInspectedSeller.shopName})...
                  </p>
                  <button
                    type="button"
                    onClick={() => setHeaderInspectedSeller(null)}
                    className="mt-2 min-h-[38px] px-4 rounded-xl bg-slate-900 text-white text-xs font-extrabold cursor-pointer"
                  >
                    ← एडमिन में वापस
                  </button>
                </div>
              </div>
            }
          >
            <LazyHeaderSellerApp
              products={products}
              orders={orders}
              storeSettings={storeSettings}
              adminInspectSeller={{
                id: headerInspectedSeller.id,
                shopName: headerInspectedSeller.shopName,
                ownerName: headerInspectedSeller.ownerName,
                mobile: headerInspectedSeller.mobile,
                shopAddress: headerInspectedSeller.shopAddress,
                commissionPercent: headerInspectedSeller.commissionPercent,
                pinVersion: headerInspectedSeller.pinVersion,
              }}
              onAdminInspectAction={(action, details) =>
                appendHeaderSellerAudit(headerInspectedSeller, action, details)
              }
              onExit={() => setHeaderInspectedSeller(null)}
              onAddProduct={(p) => {
                appendHeaderSellerAudit(
                  headerInspectedSeller,
                  'प्रोडक्ट जोड़ा गया',
                  p.title
                );
                onAddProduct(p);
              }}
              onUpdateProduct={(productId, updates) => {
                appendHeaderSellerAudit(
                  headerInspectedSeller,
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

