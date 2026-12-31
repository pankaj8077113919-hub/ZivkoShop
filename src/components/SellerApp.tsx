import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { compressBulkImageToJpeg1200 } from '../utils/imageCompressor';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  ImagePlus,
  IndianRupee,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  Package,
  Palette,
  Pencil,
  Phone,
  PhoneCall,
  Plus,
  Printer,
  RotateCcw,
  Ruler,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Trash2,
  UserPlus,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import {
  Product,
  ProductAnglePhoto,
  ProductColorOption,
  ProductVideoPart,
  SellerKycApplication,
  StoreOrder,
  StoreSettings,
} from '../types';
import { formatINR } from '../data/products';
import {
  clearInMemoryAuthToken,
  getInMemoryAuthToken,
  normalizePhoneIndiaDigits,
  requestTelegramBackupAlertOnServer,
  sendSellerLoginGmailOtpOnServer,
  verifySellerLoginGmailOtpOnServer,
  verifySellerPinOnServer,
  verifyServerSessionDetailed,
} from '../utils/serverAuthClient';
import { isRateLimitPaused } from '../utils/rateLimitBackoff';
import {
  syncProductToCloud,
  updateOrderSellerPickupReadyInCloud,
} from '../utils/firebaseStoreSync';
import { useHindiVoiceGuide } from '../utils/hindiVoiceGuide';
import { analyzeUploadedProductPhotosWithAi } from '../utils/aiPhotoVisionClient';
import {
  analyzeSuspiciousSellerProduct,
  dispatchAiSecurityAlert,
} from '../utils/aiSecurityMonitor';
import {
  COMPLETE_SIZE_CHARTS,
  CompleteSizeChartKey,
  findColorChartEntry,
  FOUR_PHOTO_SLOTS,
  FULL_COLOR_CHART,
  getColorSwatchStyle,
  mapAiPresetToSizeChartKey,
  parseHindiVoiceProductPrompt,
  parseHindiVoiceStockCommand,
} from '../utils/colorAndSizeCharts';
import {
  assignPhotoToVariantQueue,
  batchAssignPhotosAcrossColorVariants,
  captureCompressedVideoFrame,
  countVariantFilledPhotos,
  getNextEmptySlotKey,
  getSlotSequenceMeta,
  getVariantDraftSummary,
  swapVariantPhotoSlots,
  uploadCompressedPhotoToStorage,
} from '../utils/sellerPhotoQueue';
import {
  getTotalProductVideoParts,
  reindexVideoParts,
} from '../utils/sellerVideoQueue';
import { SellerVideoPartsSection } from './SellerVideoPartsSection';
import {
  calculateSellerRateBreakdown,
  resolveCommissionPercent,
} from '../utils/commissionLedger';
import {
  FieldVoiceButton,
  HindiVoiceMicButton,
  HindiVoiceToggleButton,
} from './HindiVoiceGuideUI';
import { PWAInstallButton } from './PWAInstallButton';
import { BrandedVoiceCallModal } from './BrandedVoiceCallModal';
import { AdminSellerVideoCallModal } from './AdminSellerVideoCallModal';
import { IncomingCallHeadsUpBanner } from './IncomingCallHeadsUpBanner';
import { TestRingtoneButton } from './TestRingtoneButton';
import {
  ActiveCallDoc,
  declineIncomingVoiceCall,
  installGlobalCallAudioUnlocker,
  maskIndianMobile,
  publishSellerOnlinePresence,
  subscribeToSellerIncomingCalls,
} from '../utils/webrtcCallService';
import { requestCallNotificationPermission } from '../utils/callNotificationService';
import {
  AutoActivatedSellerPayload,
  SellerKycRegistration,
} from './SellerKycRegistration';
import { LegalPageTab, LegalPolicyPage } from './LegalPolicyPage';

interface SellerAppProps {
  products: Product[];
  orders: StoreOrder[];
  storeSettings: StoreSettings;
  onExit: () => void;
  onAddProduct: (
    product: Product
  ) => void | { ok: boolean; queueCount?: number; error?: string };
  onUpdateProduct: (productId: string, updates: Partial<Product>) => void;
  onUpdateShopPhoto?: (sellerId: string, shopPhotoUrl: string) => void;
  onOrderSellerPickupUpdated?: (
    orderId: string,
    sellerPickupReady: NonNullable<StoreOrder['sellerPickupReady']>,
    updatedAt: string,
    trackingNote?: string
  ) => void;
  onSellerKycSubmitted?: (application: SellerKycApplication) => void;
  onSellerAutoActivated?: (seller: AutoActivatedSellerPayload) => void;
  onRequestLiveInspection?: (
    orderId: string,
    sellerShopName: string,
    note?: string
  ) => void;
  adminInspectSeller?: {
    id: string;
    shopName?: string;
    ownerName?: string;
    mobile?: string;
    shopAddress?: string;
    commissionPercent?: number;
    pinVersion?: number;
  };
  onAdminInspectAction?: (action: string, details?: string) => void;
}

interface ActiveSellerSession {
  id: string;
  shopName: string;
  ownerName: string;
  mobile: string;
  shopAddress: string;
  commissionPercent: number;
  pinVersion: number;
}

type SellerTab = 'products' | 'orders' | 'returns' | 'payouts';

type FourPhotoSlotKey = 'Front' | 'Back' | 'Side' | 'Close-up';

interface SellerColorVariantDraft {
  id: string;
  name: string;
  hex: string;
  inStock: boolean;
  slots: Partial<Record<FourPhotoSlotKey, string>>;
  videoParts?: ProductVideoPart[];
  sizeStock: Record<string, number>;
}

function createInitialColorVariants(sizes: string[]): SellerColorVariantDraft[] {
  const defaultEntry = FULL_COLOR_CHART[0];
  const stockMap: Record<string, number> = {};
  sizes.forEach((sz) => {
    stockMap[sz] = 0;
  });
  return [
    {
      id: `sc-${defaultEntry.id}-${Date.now()}`,
      name: defaultEntry.displayName,
      hex: defaultEntry.hex,
      inStock: false,
      slots: {},
      sizeStock: stockMap,
    },
  ];
}

async function compressSellerImageFile(file: File): Promise<string> {
  const { dataUrl } = await compressBulkImageToJpeg1200(file, {
    maxWidth: 1200,
    maxHeight: 1200,
    quality: 0.78,
  });
  return dataUrl;
}

function getProductTotalStock(product: Product): number {
  let sum = 0;
  let hasExplicit = false;
  for (const col of product.colors || []) {
    if (col.sizeStock && typeof col.sizeStock === 'object') {
      for (const qty of Object.values(col.sizeStock)) {
        if (typeof qty === 'number' && Number.isFinite(qty)) {
          hasExplicit = true;
          sum += Math.max(0, qty);
        }
      }
    }
  }
  return hasExplicit ? sum : 0;
}

export const SellerApp: React.FC<SellerAppProps> = ({
  products,
  orders,
  storeSettings,
  onExit,
  onAddProduct,
  onUpdateProduct,
  onUpdateShopPhoto,
  onOrderSellerPickupUpdated,
  onSellerKycSubmitted,
  onSellerAutoActivated,
  onRequestLiveInspection,
  adminInspectSeller,
  onAdminInspectAction,
}) => {
  const isAdminInspectMode = Boolean(adminInspectSeller?.id);
  // Authentication state
  const [checkingSession, setCheckingSession] = useState(!isAdminInspectMode);
  const [activeSeller, setActiveSeller] = useState<ActiveSellerSession | null>(
    () =>
      adminInspectSeller?.id
        ? {
            id: adminInspectSeller.id,
            shopName: adminInspectSeller.shopName?.trim() || 'ZivkoShop Seller',
            ownerName: adminInspectSeller.ownerName?.trim() || 'Shop Owner',
            mobile: adminInspectSeller.mobile?.trim() || '—',
            shopAddress:
              adminInspectSeller.shopAddress?.trim() ||
              'Kasganj Market, UP - 207123',
            commissionPercent:
              typeof adminInspectSeller.commissionPercent === 'number'
                ? adminInspectSeller.commissionPercent
                : 10,
            pinVersion: adminInspectSeller.pinVersion || 1,
          }
        : null
  );
  const [showKycRegistration, setShowKycRegistration] = useState(false);
  const [mobileInput, setMobileInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  // Optional non-blocking Gmail OTP recovery / login (below PIN input)
  const [showGmailRecovery, setShowGmailRecovery] = useState(false);
  const [recoveryGmail, setRecoveryGmail] = useState('');
  const [recoveryOtpInput, setRecoveryOtpInput] = useState('');
  const [recoveryOtpSent, setRecoveryOtpSent] = useState(false);
  const [recoveryPreviewCode, setRecoveryPreviewCode] = useState('');
  const [recoverySending, setRecoverySending] = useState(false);
  const [recoveryVerifying, setRecoveryVerifying] = useState(false);
  const [recoveryCooldown, setRecoveryCooldown] = useState(0);
  const [recoveryStatusMsg, setRecoveryStatusMsg] = useState('');
  const [recoveryError, setRecoveryError] = useState('');
  const [tgBackupBusy, setTgBackupBusy] = useState(false);
  const [tgBackupCooldown, setTgBackupCooldown] = useState(0);
  const [tgBackupStatus, setTgBackupStatus] = useState('');

  useEffect(() => {
    if (recoveryCooldown <= 0 && tgBackupCooldown <= 0) return;
    const t = window.setInterval(() => {
      setRecoveryCooldown((s) => (s > 0 ? s - 1 : 0));
      setTgBackupCooldown((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [recoveryCooldown, tgBackupCooldown]);

  // Dashboard state
  const [activeTab, setActiveTab] = useState<SellerTab>('products');
  const [toastMsg, setToastMsg] = useState('');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);

  // Add product form state (Zero-Typing Hindi AI + 24-Color Chart x 4 Photos + Full Size Charts)
  const [showAddForm, setShowAddForm] = useState(false);
  const [prodTitle, setProdTitle] = useState('');
  const [prodCategory, setProdCategory] = useState(
    () => storeSettings.categories?.find((c) => c.id !== 'All')?.id || 'Fashion'
  );
  const [prodMrp, setProdMrp] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [sizeChartKey, setSizeChartKey] =
    useState<CompleteSizeChartKey>('adults_topwear');
  const [selectedSizes, setSelectedSizes] = useState<string[]>(
    () => [...COMPLETE_SIZE_CHARTS.adults_topwear.sizes.slice(1, 6)]
  );
  const [customSizeInput, setCustomSizeInput] = useState('');
  const [showChartPreview, setShowChartPreview] = useState(false);
  const [colorVariants, setColorVariants] = useState<SellerColorVariantDraft[]>(
    () => createInitialColorVariants(COMPLETE_SIZE_CHARTS.adults_topwear.sizes.slice(1, 6))
  );
  const [bulkStockInput, setBulkStockInput] = useState('');
  const [customColorName, setCustomColorName] = useState('');
  const [customColorHex, setCustomColorHex] = useState('#0F766E');
  const [activeVariantIdx, setActiveVariantIdx] = useState(0);
  const [slotBusyKey, setSlotBusyKey] = useState<string | null>(null);
  const [cameraQueueVariantId, setCameraQueueVariantId] = useState<string | null>(
    null
  );
  const [cameraFacingMode, setCameraFacingMode] = useState<
    'environment' | 'user'
  >('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraCaptureFlash, setCameraCaptureFlash] = useState(false);
  const [cameraLastAssignedLabel, setCameraLastAssignedLabel] = useState('');
  const cameraVideoRef = React.useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = React.useRef<MediaStream | null>(null);
  const fallbackCameraInputRef = React.useRef<HTMLInputElement | null>(null);
  const fallbackQueueVariantIdRef = React.useRef<string | null>(null);
  const [productVideoParts, setProductVideoParts] = useState<
    ProductVideoPart[]
  >([]);
  const [prodDesc, setProdDesc] = useState('');
  const [prodHighlights, setProdHighlights] = useState<string[]>([]);
  const [specFabric, setSpecFabric] = useState('');
  const [specFit, setSpecFit] = useState('');
  const [specWashCare, setSpecWashCare] = useState('');
  const [aiMagicBusy, setAiMagicBusy] = useState(false);
  const [aiMagicNote, setAiMagicNote] = useState('');
  const [prodFormError, setProdFormError] = useState('');

  // Quick edit product title/price/stock & per-variant stock drawer state
  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [variantMatrixProdId, setVariantMatrixProdId] = useState<string | null>(
    null
  );
  const [editTitleVal, setEditTitleVal] = useState('');
  const [editPriceVal, setEditPriceVal] = useState('');
  const [editMrpVal, setEditMrpVal] = useState('');
  const [editStockVal, setEditStockVal] = useState('');
  const [editPhotos, setEditPhotos] = useState<string[]>([]);
  const [editPhotosBusy, setEditPhotosBusy] = useState(false);
  const [sellerBulkUrlsInput, setSellerBulkUrlsInput] = useState('');
  const [sellerEditBulkUrlsInput, setSellerEditBulkUrlsInput] = useState('');
  const [shopPhotoBusy, setShopPhotoBusy] = useState(false);
  const [activeCallOrder, setActiveCallOrder] = useState<StoreOrder | null>(
    null
  );
  const [incomingSellerCall, setIncomingSellerCall] =
    useState<ActiveCallDoc | null>(null);
  const [incomingSellerCallAnswered, setIncomingSellerCallAnswered] =
    useState(false);
  const dismissedSellerCallRef = React.useRef<Set<string>>(new Set());
  const answeredSellerCallRef = React.useRef<boolean>(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalPageTab | null>(null);
  const [packingSlipTarget, setPackingSlipTarget] = useState<{
    order: StoreOrder;
    myItems: StoreOrder['items'];
    mySubtotal: number;
  } | null>(null);

  const { speakField, stopVoice } = useHindiVoiceGuide();

  useEffect(() => {
    return () => {
      stopVoice();
    };
  }, [stopVoice]);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? '' : cur));
    }, 3200);
  }, []);

  const forceLogoutWithReason = useCallback((reasonMsg: string) => {
    clearInMemoryAuthToken('seller');
    setActiveSeller(null);
    setPinInput('');
    setAuthError(reasonMsg);
  }, []);

  // 1. Check active in-memory session on mount (skipped in Admin-scoped inspection view)
  useEffect(() => {
    if (isAdminInspectMode && adminInspectSeller?.id) {
      setActiveSeller({
        id: adminInspectSeller.id,
        shopName: adminInspectSeller.shopName?.trim() || 'ZivkoShop Seller',
        ownerName: adminInspectSeller.ownerName?.trim() || 'Shop Owner',
        mobile: adminInspectSeller.mobile?.trim() || '—',
        shopAddress:
          adminInspectSeller.shopAddress?.trim() ||
          'Kasganj Market, UP - 207123',
        commissionPercent:
          typeof adminInspectSeller.commissionPercent === 'number'
            ? adminInspectSeller.commissionPercent
            : 10,
        pinVersion: adminInspectSeller.pinVersion || 1,
      });
      setCheckingSession(false);
      return;
    }
    let active = true;
    (async () => {
      const check = await verifyServerSessionDetailed('seller');
      if (!active) return;
      if (check.valid && check.sellerId && check.shopName) {
        setActiveSeller({
          id: check.sellerId,
          shopName: check.shopName,
          ownerName: check.ownerName || 'Shop Owner',
          mobile: check.sellerMobile || '',
          shopAddress: check.shopAddress || 'Kasganj Market, UP - 207123',
          commissionPercent:
            typeof check.commissionPercent === 'number'
              ? check.commissionPercent
              : 10,
          pinVersion: check.pinVersion || 1,
        });
      }
      setCheckingSession(false);
    })();
    return () => {
      active = false;
    };
  }, [isAdminInspectMode, adminInspectSeller?.id]);

  // 2. Instant real-time revocation for THIS Seller via Firestore storeSettings.sellersSync (ignored in Admin inspection)
  useEffect(() => {
    if (isAdminInspectMode || !activeSeller) return;
    const syncList = storeSettings.sellersSync;
    if (!Array.isArray(syncList) || syncList.length === 0) return;
    const mySync = syncList.find((s) => s.id === activeSeller.id);
    if (!mySync) {
      if (activeSeller.id !== 'seller_owner_zivkoshop') {
        forceLogoutWithReason(
          'आपका दुकानदार अकाउंट ओनर द्वारा हटा दिया गया है। कृपया ओनर से संपर्क करें।'
        );
      }
      return;
    }
    if (!mySync.active) {
      forceLogoutWithReason(
        `🚫 ${mySync.shopName}: आपका दुकानदार अकाउंट ओनर द्वारा बंद (Blocked) कर दिया गया है।`
      );
      return;
    }
    if (mySync.pinVersion !== activeSeller.pinVersion) {
      forceLogoutWithReason(
        '🔐 ओनर ने आपका Seller PIN बदल दिया है। कृपया नए PIN से दोबारा लॉगिन करें।'
      );
      return;
    }
    // Keep latest shop metadata (commission/address/shopName) fresh in session
    if (
      mySync.shopName !== activeSeller.shopName ||
      mySync.shopAddress !== activeSeller.shopAddress ||
      mySync.commissionPercent !== activeSeller.commissionPercent
    ) {
      setActiveSeller((prev) =>
        prev
          ? {
              ...prev,
              shopName: mySync.shopName,
              ownerName: mySync.ownerName,
              shopAddress: mySync.shopAddress,
              commissionPercent: mySync.commissionPercent,
            }
          : prev
      );
    }
  }, [
    activeSeller,
    storeSettings.sellersSync,
    forceLogoutWithReason,
  ]);

  // 3. Server heartbeat verification every 12s & on focus
  useEffect(() => {
    if (!activeSeller) return;
    const checkNow = async () => {
      if (isRateLimitPaused()) return;
      const res = await verifyServerSessionDetailed('seller');
      if (!res.valid && res.reason !== 'network') {
        if (res.reason === 'seller_blocked') {
          forceLogoutWithReason(
            '🚫 आपका दुकानदार अकाउंट ओनर द्वारा बंद (Blocked) कर दिया गया है।'
          );
        } else if (res.reason === 'pin_rotated') {
          forceLogoutWithReason(
            '🔐 आपका Seller PIN ओनर द्वारा बदल दिया गया है। कृपया नया PIN डालें।'
          );
        } else if (res.reason === 'seller_removed') {
          forceLogoutWithReason(
            'आपका दुकानदार अकाउंट ओनर द्वारा हटा दिया गया है।'
          );
        } else {
          forceLogoutWithReason(
            'आपका लॉगिन सेशन समाप्त हो गया है। कृपया दोबारा लॉगिन करें।'
          );
        }
      }
    };
    const timer = window.setInterval(() => void checkNow(), 12_000);
    const onFocus = () => void checkNow();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [activeSeller, forceLogoutWithReason]);

  const verifyAndOpenSeller = async (cleanMobile: string, cleanPin: string) => {
    setAuthBusy(true);
    const res = await verifySellerPinOnServer(cleanMobile, cleanPin);
    setAuthBusy(false);
    if (!res.ok || !res.sellerId || !res.shopName) {
      const failKey = `pmm_seller_pin_fails_${cleanMobile || 'pin'}`;
      const fails = Number(sessionStorage.getItem(failKey) || '0') + 1;
      sessionStorage.setItem(failKey, String(fails));
      if (fails >= 3 && !res.kycPending && !res.sellerBlocked) {
        void dispatchAiSecurityAlert(
          {
            role: 'seller',
            name: cleanMobile ? `Seller Mobile +91 ${cleanMobile}` : 'Seller PIN Attempt',
            mobile: cleanMobile || 'PIN Only',
            reason: `दुकानदार लॉगिन में लगातार ${fails} बार गलत Seller PIN प्रयास`,
            details: res.error || 'Multiple wrong PIN attempts on Seller App',
            severity: 'high',
            cooldownKey: `seller_pin_fail_${cleanMobile || 'pin'}`,
          },
          storeSettings
        );
      }
      setAuthError(
        res.error ||
          'गलत मोबाइल नंबर या Seller PIN! कृपया ओनर से सही जानकारी लेकर प्रयास करें।'
      );
      return;
    }
    sessionStorage.removeItem(`pmm_seller_pin_fails_${cleanMobile || 'pin'}`);
    setActiveSeller({
      id: res.sellerId,
      shopName: res.shopName,
      ownerName: res.ownerName || 'Shop Owner',
      mobile: res.sellerMobile || cleanMobile,
      shopAddress: res.shopAddress || 'Kasganj Market, UP - 207123',
      commissionPercent:
        typeof res.commissionPercent === 'number' ? res.commissionPercent : 10,
      pinVersion: res.pinVersion || 1,
    });
    setPinInput('');
    void requestCallNotificationPermission();
  };

  const handleSellerLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setAuthError('');
    const cleanMobile = mobileInput.replace(/\D/g, '').slice(-10);
    const cleanPin = pinInput.replace(/\D/g, '').slice(0, 6);
    if (cleanMobile.length > 0 && cleanMobile.length !== 10) {
      setAuthError(
        'कृपया पूरा 10 अंकों का मोबाइल नंबर दर्ज करें (या खाली छोड़कर सीधे PIN से लॉगिन करें)।'
      );
      return;
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setAuthError('कृपया ओनर द्वारा दिया गया 4 से 6 अंकों का Seller PIN दर्ज करें।');
      return;
    }
    await verifyAndOpenSeller(cleanMobile, cleanPin);
  };

  const handleSendLoginGmailOtp = async () => {
    setRecoveryError('');
    setRecoveryStatusMsg('');
    const cleanGmail = recoveryGmail.trim().toLowerCase();
    const cleanMobile = mobileInput.replace(/\D/g, '').slice(-10);
    if (!/^[a-z0-9._%+-]+@(gmail|googlemail)\.com$/i.test(cleanGmail)) {
      setRecoveryError(
        'कृपया सही Gmail ID दर्ज करें (जैसे: yourname@gmail.com)।'
      );
      return;
    }
    if (cleanMobile.length > 0 && cleanMobile.length !== 10) {
      setRecoveryError(
        'मोबाइल नंबर पूरा 10 अंकों का डालें या खाली छोड़कर आगे बढ़ें।'
      );
      return;
    }
    setRecoverySending(true);
    const res = await sendSellerLoginGmailOtpOnServer({
      gmail: cleanGmail,
      mobile: cleanMobile || undefined,
      emailjsServiceId: storeSettings.emailjsServiceId,
      emailjsTemplateId: storeSettings.emailjsTemplateId,
      emailjsPublicKey: storeSettings.emailjsPublicKey,
    });
    setRecoverySending(false);
    if (!res.ok) {
      if (res.retryAfterSeconds) {
        setRecoveryCooldown(res.retryAfterSeconds);
      }
      setRecoveryError(res.error || 'Gmail पर OTP नहीं भेजा जा सका।');
      return;
    }
    setRecoveryOtpSent(true);
    setRecoveryPreviewCode(res.otpCode || '');
    setRecoveryOtpInput('');
    setRecoveryCooldown(res.retryAfterSeconds || 60);
    setRecoveryStatusMsg(
      res.statusMessage ||
        `OTP आपके Gmail (${cleanGmail}) पर भेजा गया है। कृपया Spam/Promotions फ़ोल्डर भी देखें।`
    );
  };

  const handleRequestLoginTelegramBackup = async () => {
    setRecoveryError('');
    setTgBackupStatus('');
    setTgBackupBusy(true);
    const res = await requestTelegramBackupAlertOnServer({
      purpose: 'login',
      phone: mobileInput,
      gmail: recoveryGmail,
      note: 'Seller requested login verification backup notice',
    });
    setTgBackupBusy(false);
    if (!res.ok) {
      if (res.retryAfterSeconds) setTgBackupCooldown(res.retryAfterSeconds);
      setRecoveryError(res.error || 'Telegram बैकअप अलर्ट नहीं भेजा जा सका।');
      return;
    }
    setTgBackupCooldown(res.retryAfterSeconds || 60);
    setTgBackupStatus(
      res.statusMessage || 'Telegram बैकअप अलर्ट भेज दिया गया है।'
    );
  };

  const handleVerifyLoginGmailOtp = async () => {
    setRecoveryError('');
    const cleanGmail = recoveryGmail.trim().toLowerCase();
    const cleanMobile = mobileInput.replace(/\D/g, '').slice(-10);
    const cleanOtp = recoveryOtpInput.replace(/\D/g, '').slice(0, 6);
    if (cleanOtp.length !== 6) {
      setRecoveryError('कृपया पूरा 6-अंकों का OTP दर्ज करें।');
      return;
    }
    setRecoveryVerifying(true);
    const res = await verifySellerLoginGmailOtpOnServer({
      gmail: cleanGmail,
      otp: cleanOtp,
      mobile: cleanMobile || undefined,
    });
    setRecoveryVerifying(false);
    if (!res.ok || !res.sellerId) {
      setRecoveryError(res.error || 'गलत 6-अंकों का OTP! कृपया दोबारा जांचें।');
      return;
    }
    setActiveSeller({
      id: res.sellerId,
      shopName: res.shopName || 'ZivkoShop Partner',
      ownerName: res.ownerName || 'Partner',
      mobile: res.sellerMobile || cleanMobile,
      shopAddress: res.shopAddress || '',
      commissionPercent:
        typeof res.commissionPercent === 'number' ? res.commissionPercent : 10,
      pinVersion: res.pinVersion || 1,
    });
    setPinInput('');
    setRecoveryOtpInput('');
    setRecoveryOtpSent(false);
    setRecoveryPreviewCode('');
    setRecoveryStatusMsg('');
    setShowGmailRecovery(false);
    void requestCallNotificationPermission();
  };

  const handleLogout = () => {
    clearInMemoryAuthToken('seller');
    setActiveSeller(null);
    setPinInput('');
    setAuthError('');
  };

  // STRICT TENANT SCOPING: Only this seller's products
  const myProducts = useMemo(() => {
    if (!activeSeller) return [];
    return products.filter((p) => p.sellerId === activeSeller.id);
  }, [products, activeSeller]);

  // STRICT TENANT SCOPING: Only orders containing this seller's items
  const myOrders = useMemo(() => {
    if (!activeSeller) return [];
    return orders
      .filter((order) =>
        (order.items || []).some((it) => it.sellerId === activeSeller.id)
      )
      .map((order) => {
        const myItems = (order.items || []).filter(
          (it) => it.sellerId === activeSeller.id
        );
        const mySubtotal = myItems.reduce(
          (sum, it) => sum + Number(it.lineTotal || it.unitPrice * it.quantity || 0),
          0
        );
        return { order, myItems, mySubtotal };
      });
  }, [orders, activeSeller]);

  const myReturnOrders = useMemo(
    () => myOrders.filter(({ order }) => Boolean(order.returnRequest)),
    [myOrders]
  );

  const sellerOrderIdsKey = useMemo(
    () => myOrders.map(({ order }) => order.orderId).join(','),
    [myOrders]
  );

  // Listen for incoming calls targeting this Seller & request notification permission on login
  useEffect(() => {
    installGlobalCallAudioUnlocker();
    if (!activeSeller) {
      answeredSellerCallRef.current = false;
      setIncomingSellerCallAnswered(false);
      setIncomingSellerCall(null);
      return;
    }
    void requestCallNotificationPermission();
    const orderIds = sellerOrderIdsKey
      ? sellerOrderIdsKey.split(',').filter(Boolean)
      : [];
    const unsub = subscribeToSellerIncomingCalls({
      sellerId: activeSeller.id,
      myOrderIds: orderIds,
      onIncomingCall: (callDoc) => {
        if (!callDoc) {
          if (!answeredSellerCallRef.current) {
            setIncomingSellerCallAnswered(false);
            setIncomingSellerCall(null);
          }
          return;
        }
        if (dismissedSellerCallRef.current.has(callDoc.callSessionId)) {
          return;
        }
        if (answeredSellerCallRef.current) {
          return;
        }
        setIncomingSellerCall((prev) =>
          prev?.callSessionId === callDoc.callSessionId ? prev : callDoc
        );
      },
    });
    return () => unsub();
  }, [activeSeller, sellerOrderIdsKey]);

  // Publish live online presence heartbeat while Seller is active on Seller App
  useEffect(() => {
    if (!activeSeller) return;
    const sellerId = activeSeller.id;
    const shopName = activeSeller.shopName;
    void publishSellerOnlinePresence(sellerId, shopName, true);
    const heartbeat = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void publishSellerOnlinePresence(sellerId, shopName, true);
      }
    }, 20_000);
    const handleVisibility = () => {
      void publishSellerOnlinePresence(
        sellerId,
        shopName,
        document.visibilityState !== 'hidden'
      );
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibility);
      void publishSellerOnlinePresence(sellerId, shopName, false);
    };
  }, [activeSeller]);

  // ऑटो-सुरक्षा अलर्ट delay monitor for unready seller orders (> 4 hours)
  useEffect(() => {
    if (!activeSeller || myOrders.length === 0) return;
    const now = Date.now();
    const FOUR_HOURS_MS = 4 * 60 * 60 * 1000;
    for (const { order } of myOrders) {
      if (
        order.archived ||
        order.status === 'Delivered' ||
        order.status === 'Cancelled' ||
        order.status === 'Refund Initiated' ||
        order.status === 'Out for Delivery'
      ) {
        continue;
      }
      const isReady = Boolean(order.sellerPickupReady?.[activeSeller.id]?.ready);
      const ageMs = order.createdTimestamp ? now - order.createdTimestamp : 0;
      if (!isReady && ageMs > FOUR_HOURS_MS) {
        void dispatchAiSecurityAlert(
          {
            role: 'seller',
            userId: activeSeller.id,
            name: `${activeSeller.ownerName} (${activeSeller.shopName})`,
            mobile: activeSeller.mobile,
            reason: `ऑर्डर ${order.orderId} तैयार/पैक करने में ${Math.round(ageMs / (60 * 60 * 1000))} घंटे की देरी`,
            details: `Customer: ${order.customerName} | Status: ${order.status}`,
            severity: 'warning',
            cooldownKey: `seller_order_delay_${activeSeller.id}_${order.orderId}`,
            cooldownMs: 12 * 60 * 60 * 1000,
          },
          storeSettings
        );
      }
    }
  }, [activeSeller, myOrders, storeSettings]);

  const todaysOrdersCount = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const cutoff = startOfToday.getTime();
    return myOrders.filter(
      ({ order }) =>
        typeof order.createdTimestamp === 'number' &&
        order.createdTimestamp >= cutoff
    ).length;
  }, [myOrders]);

  // Payout calculations strictly for this shop
  const payoutStats = useMemo(() => {
    if (!activeSeller) {
      return {
        deliveredGross: 0,
        ownerCommission: 0,
        netPayable: 0,
        processingGross: 0,
        deliveredCount: 0,
      };
    }
    let deliveredGross = 0;
    let ownerCommission = 0;
    let netPayable = 0;
    let processingGross = 0;
    let deliveredCount = 0;

    for (const { order, myItems } of myOrders) {
      if (order.status === 'Cancelled' || order.status === 'Refund Initiated') {
        continue;
      }
      const isRefundedReturn =
        order.returnRequest?.status === 'Completed' &&
        order.returnRequest.requestType === 'refund';
      if (isRefundedReturn) continue;

      const isDelivered = order.status === 'Delivered';
      if (isDelivered) deliveredCount += 1;

      for (const item of myItems) {
        const lineAmt = Number(item.lineTotal || item.unitPrice * item.quantity || 0);
        const commPct =
          typeof item.sellerCommissionPercent === 'number'
            ? item.sellerCommissionPercent
            : activeSeller.commissionPercent;
        if (isDelivered) {
          deliveredGross += lineAmt;
          const commAmt = Math.round((lineAmt * commPct) / 100);
          ownerCommission += commAmt;
          netPayable += Math.max(0, lineAmt - commAmt);
        } else {
          processingGross += lineAmt;
        }
      }
    }

    return {
      deliveredGross,
      ownerCommission,
      netPayable,
      processingGross,
      deliveredCount,
    };
  }, [myOrders, activeSeller]);

  const availableCategories = useMemo(() => {
    const cats = (storeSettings.categories || []).filter((c) => c.id && c.label);
    if (cats.length > 0) return cats;
    return [
      { id: 'Fashion', label: 'Fashion' },
      { id: 'Men', label: 'Men' },
      { id: 'Women', label: 'Women' },
      { id: 'Kids', label: 'Kids' },
      { id: 'Footwear', label: 'Footwear' },
      { id: 'Groceries', label: 'Groceries' },
    ];
  }, [storeSettings.categories]);

  const safeActiveVariantIdx = Math.min(
    activeVariantIdx,
    Math.max(0, colorVariants.length - 1)
  );
  const activeColorVariant = colorVariants[safeActiveVariantIdx];
  const draftSummary = useMemo(
    () => getVariantDraftSummary(colorVariants),
    [colorVariants]
  );
  const activeVariantFilledCount = activeColorVariant
    ? countVariantFilledPhotos(activeColorVariant.slots)
    : 0;
  const activeVariantNextSlot = activeColorVariant
    ? getNextEmptySlotKey(activeColorVariant.slots)
    : null;
  const activeVariantNextMeta = getSlotSequenceMeta(activeVariantNextSlot);
  const cameraTargetVariant = useMemo(
    () =>
      cameraQueueVariantId
        ? colorVariants.find((v) => v.id === cameraQueueVariantId) || null
        : null,
    [colorVariants, cameraQueueVariantId]
  );
  const cameraTargetNextSlot = cameraTargetVariant
    ? getNextEmptySlotKey(cameraTargetVariant.slots)
    : null;
  const cameraTargetNextMeta = getSlotSequenceMeta(cameraTargetNextSlot);
  const cameraTargetFilledCount = cameraTargetVariant
    ? countVariantFilledPhotos(cameraTargetVariant.slots)
    : 0;

  const stopCameraQueueStream = useCallback(() => {
    if (cameraStreamRef.current) {
      cameraStreamRef.current.getTracks().forEach((track) => track.stop());
      cameraStreamRef.current = null;
    }
    if (cameraVideoRef.current) {
      cameraVideoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const closeCameraQueueModal = useCallback(() => {
    stopCameraQueueStream();
    setCameraQueueVariantId(null);
    setCameraError('');
    setCameraLastAssignedLabel('');
  }, [stopCameraQueueStream]);

  useEffect(() => {
    if (!cameraQueueVariantId) {
      stopCameraQueueStream();
      return;
    }
    let cancelled = false;
    setCameraError('');
    setCameraReady(false);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraError(
        'इस डिवाइस/ब्राउज़र में लाइव कैमरा उपलब्ध नहीं है — फ़ोन कैमरा खोल रहे हैं।'
      );
      fallbackQueueVariantIdRef.current = cameraQueueVariantId;
      stopCameraQueueStream();
      setCameraQueueVariantId(null);
      window.setTimeout(() => fallbackCameraInputRef.current?.click(), 80);
      return;
    }
    navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: cameraFacingMode },
          width: { ideal: 1280 },
          height: { ideal: 1280 },
        },
        audio: false,
      })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        cameraStreamRef.current = stream;
        if (cameraVideoRef.current) {
          cameraVideoRef.current.srcObject = stream;
          void cameraVideoRef.current
            .play()
            .then(() => {
              if (!cancelled) setCameraReady(true);
            })
            .catch(() => {
              if (!cancelled) setCameraReady(true);
            });
        } else {
          setCameraReady(true);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setCameraError(
          'लाइव कैमरा अनुमति नहीं मिली। नीचे दिए बटन से फ़ोन कैमरा इस्तेमाल करें।'
        );
        setCameraReady(false);
      });

    return () => {
      cancelled = true;
      stopCameraQueueStream();
    };
  }, [cameraQueueVariantId, cameraFacingMode, stopCameraQueueStream]);

  const openAutoCameraForActiveVariant = () => {
    if (!activeColorVariant) return;
    setProdFormError('');
    setCameraLastAssignedLabel('');
    setCameraError('');
    fallbackQueueVariantIdRef.current = activeColorVariant.id;
    setCameraQueueVariantId(activeColorVariant.id);
  };

  const handleCaptureNextQueueFrame = () => {
    if (!cameraTargetVariant || !cameraVideoRef.current) return;
    const rawDataUrl = captureCompressedVideoFrame(
      cameraVideoRef.current,
      960,
      0.78
    );
    if (!rawDataUrl) {
      setCameraError('फ़्रेम अभी तैयार नहीं है — 1 सेकंड बाद दोबारा दबाएँ।');
      return;
    }
    setCameraCaptureFlash(true);
    window.setTimeout(() => setCameraCaptureFlash(false), 180);

    const targetId = cameraTargetVariant.id;
    const targetName = cameraTargetVariant.name;
    const result = assignPhotoToVariantQueue(
      colorVariants,
      targetId,
      rawDataUrl
    );
    if (!result.assignedSlotKey) return;

    const assignedKey = result.assignedSlotKey;
    setColorVariants(result.nextVariants);
    const meta = getSlotSequenceMeta(assignedKey);
    const statusText = `${result.filledCount}/4 ${meta.shortLabel} जुड़ गई`;
    setCameraLastAssignedLabel(`✅ ${statusText}`);
    showToast(`📸 "${targetName}": ${statusText}`);

    // Upgrade draft photo to lightweight storage URL quietly in background
    const token = getInMemoryAuthToken('seller') || getInMemoryAuthToken('admin');
    if (token) {
      void uploadCompressedPhotoToStorage(rawDataUrl, token).then((storedUrl) => {
        if (storedUrl && storedUrl !== rawDataUrl) {
          setColorVariants((prev) =>
            prev.map((v) =>
              v.id === targetId && v.slots[assignedKey] === rawDataUrl
                ? { ...v, slots: { ...v.slots, [assignedKey]: storedUrl } }
                : v
            )
          );
        }
      });
    }

    if (!result.nextEmptySlotKey) {
      showToast(`🎉 "${targetName}" की चारों फ़ोटो तैयार हैं!`);
      window.setTimeout(() => {
        closeCameraQueueModal();
      }, 360);
    }
  };

  const handleFallbackQueueFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files || []).filter(
      (f) => !f.type || f.type.startsWith('image/')
    );
    e.target.value = '';
    const targetId = fallbackQueueVariantIdRef.current || activeColorVariant?.id;
    if (files.length === 0 || !targetId) return;
    setProdFormError('');
    setSlotBusyKey(`${targetId}-queue`);
    try {
      const token =
        getInMemoryAuthToken('seller') || getInMemoryAuthToken('admin');
      const storedUrls: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const compressed = await compressSellerImageFile(files[i]);
        storedUrls.push(
          await uploadCompressedPhotoToStorage(compressed, token)
        );
        if (i < files.length - 1) {
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }
      }
      if (storedUrls.length > 1) {
        const batched = batchAssignPhotosAcrossColorVariants(
          colorVariants,
          targetId,
          storedUrls,
          (existing, batchIdx) => {
            const usedNames = new Set(
              existing.map((c) => c.name.trim().toLowerCase())
            );
            const nextEntry =
              FULL_COLOR_CHART.find(
                (entry) =>
                  !usedNames.has(entry.displayName.toLowerCase()) &&
                  !usedNames.has(entry.nameEn.toLowerCase())
              ) ||
              FULL_COLOR_CHART[
                (existing.length + batchIdx) % FULL_COLOR_CHART.length
              ];
            const nextSizeStock: Record<string, number> = {};
            selectedSizes.forEach((sz) => {
              nextSizeStock[sz] = 0;
            });
            return {
              id: `sc-cam-${Date.now().toString(36)}-${existing.length}-${batchIdx}`,
              name: nextEntry.displayName,
              hex: nextEntry.hex,
              inStock: false,
              slots: {},
              sizeStock: nextSizeStock,
            };
          }
        );
        setColorVariants(batched.nextVariants);
        setActiveVariantIdx(batched.lastTouchedVariantIndex);
        showToast(
          `📸 ${batched.assignedPhotosCount} फ़ोटो एक साथ सुरक्षित जुड़ गईं!`
        );
        closeCameraQueueModal();
        return;
      }
      const result = assignPhotoToVariantQueue(
        colorVariants,
        targetId,
        storedUrls[0]
      );
      if (!result.assignedSlotKey) return;
      setColorVariants(result.nextVariants);
      const targetColor = colorVariants.find((v) => v.id === targetId);
      const meta = getSlotSequenceMeta(result.assignedSlotKey);
      showToast(
        `📸 "${targetColor?.name || 'रंग'}": ${result.filledCount}/4 ${meta.shortLabel} जुड़ गई`
      );
      if (result.nextEmptySlotKey) {
        setCameraLastAssignedLabel(
          `✅ ${result.filledCount}/4 ${meta.shortLabel} जुड़ गई — अगली खींचें`
        );
      } else {
        showToast(`🎉 "${targetColor?.name || 'रंग'}" की चारों फ़ोटो तैयार हैं!`);
        closeCameraQueueModal();
      }
    } catch {
      setProdFormError('कैमरा फ़ोटो लोड नहीं हो सकी। कृपया दोबारा प्रयास करें।');
    } finally {
      setSlotBusyKey(null);
    }
  };

  const handleToggleColorChartSwatch = (entry: (typeof FULL_COLOR_CHART)[number]) => {
    const existingIdx = colorVariants.findIndex(
      (c) =>
        c.name.toLowerCase() === entry.displayName.toLowerCase() ||
        c.name.toLowerCase() === entry.nameEn.toLowerCase()
    );
    if (existingIdx >= 0) {
      setActiveVariantIdx(existingIdx);
      speakField(
        `seller-color-${entry.id}`,
        `${entry.nameHi} रंग चुना गया। नीचे इसकी 4 फ़ोटो लगा सकते हैं।`
      );
      return;
    }
    if (colorVariants.length >= 16) {
      setProdFormError('अधिकतम 16 रंग एक प्रोडक्ट में जोड़े जा सकते हैं।');
      return;
    }
    const nextSizeStock: Record<string, number> = {};
    selectedSizes.forEach((sz) => {
      nextSizeStock[sz] = 0;
    });
    const newVar: SellerColorVariantDraft = {
      id: `sc-${entry.id}-${Date.now()}`,
      name: entry.displayName,
      hex: entry.hex,
      inStock: false,
      slots: {},
      sizeStock: nextSizeStock,
    };
    setColorVariants((prev) => {
      const next = [...prev, newVar];
      setActiveVariantIdx(next.length - 1);
      return next;
    });
    speakField(
      `seller-color-add-${entry.id}`,
      `${entry.nameHi} रंग जोड़ दिया गया है। अब इसकी सामने, पीछे, बगल और पास की फ़ोटो खींचें।`
    );
  };

  const handleRemoveColorVariant = (idx: number) => {
    if (colorVariants.length <= 1) return;
    setColorVariants((prev) => prev.filter((_, i) => i !== idx));
    setActiveVariantIdx(0);
  };

  const assignBulkUrlsToVariant = (variantIdx: number, rawText: string) => {
    const urls = rawText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(
        (line) =>
          /^https?:\/\//i.test(line) ||
          line.startsWith('/') ||
          /^data:image\//i.test(line)
      );
    if (urls.length === 0) {
      setProdFormError(
        'कृपया हर लाइन में 1 सही फ़ोटो लिंक (https://..., /..., या image URL) पेस्ट करें।'
      );
      return;
    }
    const targetVariant = colorVariants[variantIdx] || colorVariants[0];
    if (!targetVariant) return;
    const batched = batchAssignPhotosAcrossColorVariants(
      colorVariants,
      targetVariant.id,
      urls,
      (existing, batchIdx) => {
        const usedNames = new Set(
          existing.map((c) => c.name.trim().toLowerCase())
        );
        const nextEntry =
          FULL_COLOR_CHART.find(
            (entry) =>
              !usedNames.has(entry.displayName.toLowerCase()) &&
              !usedNames.has(entry.nameEn.toLowerCase())
          ) ||
          FULL_COLOR_CHART[
            (existing.length + batchIdx) % FULL_COLOR_CHART.length
          ];
        const nextSizeStock: Record<string, number> = {};
        selectedSizes.forEach((sz) => {
          nextSizeStock[sz] = 0;
        });
        return {
          id: `sc-url-${Date.now().toString(36)}-${existing.length}-${batchIdx}`,
          name: nextEntry.displayName,
          hex: nextEntry.hex,
          inStock: false,
          slots: {},
          sizeStock: nextSizeStock,
        };
      }
    );
    setColorVariants(batched.nextVariants);
    setActiveVariantIdx(batched.lastTouchedVariantIndex);
    setSellerBulkUrlsInput('');
    setProdFormError('');
    showToast(`✅ ${batched.assignedPhotosCount} फ़ोटो लिंक एक साथ जुड़ गए!`);
  };

  const handleSlotFileUpload = async (
    variantIdx: number,
    slotKey: FourPhotoSlotKey,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files || []).filter(
      (f) => !f.type || f.type.startsWith('image/')
    );
    e.target.value = '';
    if (files.length === 0) return;
    setProdFormError('');
    setSlotBusyKey(`${variantIdx}-${slotKey}`);
    try {
      const token =
        getInMemoryAuthToken('seller') || getInMemoryAuthToken('admin');
      const storedUrls: string[] = [];
      for (const file of files) {
        const compressed = await compressSellerImageFile(file);
        storedUrls.push(
          await uploadCompressedPhotoToStorage(compressed, token)
        );
      }

      if (storedUrls.length === 1) {
        setColorVariants((prev) =>
          prev.map((v, idx) =>
            idx === variantIdx
              ? { ...v, slots: { ...v.slots, [slotKey]: storedUrls[0] } }
              : v
          )
        );
        return;
      }

      // Multiple files chosen: put first into tapped slot, then append ALL remaining files across color batches!
      const withFirst = colorVariants.map((v, idx) =>
        idx === variantIdx
          ? { ...v, slots: { ...v.slots, [slotKey]: storedUrls[0] } }
          : v
      );
      const targetVariant = withFirst[variantIdx] || withFirst[0];
      const remaining = storedUrls.slice(1);
      const batched = batchAssignPhotosAcrossColorVariants(
        withFirst,
        targetVariant.id,
        remaining,
        (existing, batchIdx) => {
          const usedNames = new Set(
            existing.map((c) => c.name.trim().toLowerCase())
          );
          const nextEntry =
            FULL_COLOR_CHART.find(
              (entry) =>
                !usedNames.has(entry.displayName.toLowerCase()) &&
                !usedNames.has(entry.nameEn.toLowerCase())
            ) ||
            FULL_COLOR_CHART[
              (existing.length + batchIdx) % FULL_COLOR_CHART.length
            ];
          const nextSizeStock: Record<string, number> = {};
          selectedSizes.forEach((sz) => {
            nextSizeStock[sz] = 0;
          });
          return {
            id: `sc-slot-${Date.now().toString(36)}-${existing.length}-${batchIdx}`,
            name: nextEntry.displayName,
            hex: nextEntry.hex,
            inStock: false,
            slots: {},
            sizeStock: nextSizeStock,
          };
        }
      );
      setColorVariants(batched.nextVariants);
      setActiveVariantIdx(batched.lastTouchedVariantIndex);
      showToast(`🖼️ ${storedUrls.length} फ़ोटो एक साथ सुरक्षित जुड़ गईं!`);
    } catch {
      setProdFormError('फ़ोटो लोड नहीं हो सकी। कृपया दूसरी फ़ोटो चुनें।');
    } finally {
      setSlotBusyKey(null);
    }
  };

  const handleBatchGalleryUpload = async (
    variantIdx: number,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files || []).filter(
      (f) => !f.type || f.type.startsWith('image/')
    );
    e.target.value = '';
    if (files.length === 0) return;
    setProdFormError('');
    setSlotBusyKey(`${variantIdx}-batch`);
    try {
      const token =
        getInMemoryAuthToken('seller') || getInMemoryAuthToken('admin');
      const storedUrls: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const compressed = await compressSellerImageFile(files[i]);
        storedUrls.push(
          await uploadCompressedPhotoToStorage(compressed, token)
        );
        if (i < files.length - 1) {
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }
      }

      const targetVariant = colorVariants[variantIdx] || colorVariants[0];
      if (!targetVariant) return;

      const batched = batchAssignPhotosAcrossColorVariants(
        colorVariants,
        targetVariant.id,
        storedUrls,
        (existing, batchIdx) => {
          const usedNames = new Set(
            existing.map((c) => c.name.trim().toLowerCase())
          );
          const nextEntry =
            FULL_COLOR_CHART.find(
              (entry) =>
                !usedNames.has(entry.displayName.toLowerCase()) &&
                !usedNames.has(entry.nameEn.toLowerCase())
            ) || FULL_COLOR_CHART[(existing.length + batchIdx) % FULL_COLOR_CHART.length];
          const nextSizeStock: Record<string, number> = {};
          selectedSizes.forEach((sz) => {
            nextSizeStock[sz] = 0;
          });
          return {
            id: `sc-batch-${Date.now().toString(36)}-${existing.length}-${batchIdx}`,
            name: nextEntry.displayName,
            hex: nextEntry.hex,
            inStock: false,
            slots: {},
            sizeStock: nextSizeStock,
          };
        }
      );

      setColorVariants(batched.nextVariants);
      setActiveVariantIdx(batched.lastTouchedVariantIndex);

      if (batched.addedColorsCount > 0) {
        showToast(
          `🖼️ ${batched.assignedPhotosCount} फ़ोटो अपने आप ${batched.addedColorsCount + 1} रंग बैचों में सुरक्षित जुड़ गईं!`
        );
      } else {
        showToast(
          `🖼️ ${batched.assignedPhotosCount} फ़ोटो "${targetVariant.name}" के खाली स्लॉट में जुड़ गईं!`
        );
      }
    } catch {
      setProdFormError('कुछ फ़ोटो लोड नहीं हो सकीं। कृपया दूसरी इमेज चुनें।');
    } finally {
      setSlotBusyKey(null);
    }
  };

  const handleEditProductPhotosUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(e.target.files || []).filter(
      (f) => !f.type || f.type.startsWith('image/')
    );
    e.target.value = '';
    if (files.length === 0) return;
    setEditPhotosBusy(true);
    try {
      const token =
        getInMemoryAuthToken('seller') || getInMemoryAuthToken('admin');
      const storedUrls: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const compressed = await compressSellerImageFile(files[i]);
        storedUrls.push(
          await uploadCompressedPhotoToStorage(compressed, token)
        );
        if (i < files.length - 1) {
          await new Promise<void>((r) => window.setTimeout(r, 0));
        }
      }
      setEditPhotos((prev) => [...prev, ...storedUrls]);
      showToast(`🖼️ ${storedUrls.length} फ़ोटो जोड़ी गईं!`);
    } catch {
      showToast('⚠️ फ़ोटो अपलोड नहीं हो सकी। कृपया दूसरी इमेज चुनें।');
    } finally {
      setEditPhotosBusy(false);
    }
  };

  const handleAddEditBulkPhotoUrls = () => {
    const urls = sellerEditBulkUrlsInput
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(
        (line) =>
          /^https?:\/\//i.test(line) ||
          line.startsWith('/') ||
          /^data:image\//i.test(line)
      );
    if (urls.length === 0) {
      showToast('⚠️ कृपया हर लाइन में 1 सही फ़ोटो लिंक पेस्ट करें।');
      return;
    }
    setEditPhotos((prev) => [...prev, ...urls]);
    setSellerEditBulkUrlsInput('');
    showToast(`✅ ${urls.length} फ़ोटो लिंक जोड़े गए!`);
  };

  const handleShopPhotoUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    if (!activeSeller) return;
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setShopPhotoBusy(true);
    try {
      const compressed = await compressSellerImageFile(file);
      onUpdateShopPhoto?.(activeSeller.id, compressed);
      showToast('✅ आपकी दुकान की फ़ोटो सफलतापूर्वक अपडेट हो गई!');
    } catch {
      showToast('⚠️ दुकान की फ़ोटो लोड नहीं हो सकी। कृपया दूसरी इमेज चुनें।');
    } finally {
      setShopPhotoBusy(false);
    }
  };

  const handleSelectSizeChart = (chartKey: CompleteSizeChartKey) => {
    const chart = COMPLETE_SIZE_CHARTS[chartKey];
    setSizeChartKey(chartKey);
    const nextSizes = [...chart.sizes];
    setSelectedSizes(nextSizes);
    setColorVariants((prev) =>
      prev.map((v) => {
        const nextStock = { ...v.sizeStock };
        nextSizes.forEach((sz) => {
          if (typeof nextStock[sz] !== 'number') nextStock[sz] = 0;
        });
        return { ...v, sizeStock: nextStock };
      })
    );
    speakField(
      `seller-sizechart-${chartKey}`,
      `${chart.labelHi} का पूरा साइज़ चार्ट चुन लिया गया है।`
    );
  };

  const handleToggleSizeChip = (sz: string) => {
    setSelectedSizes((prev) => {
      if (prev.includes(sz)) {
        if (prev.length <= 1) return prev;
        return prev.filter((s) => s !== sz);
      }
      return [...prev, sz];
    });
  };

  const handleSetVariantSizeStock = (
    variantIdx: number,
    sz: string,
    qty: number
  ) => {
    const clean = Math.max(0, Math.round(qty));
    setColorVariants((prev) =>
      prev.map((v, idx) => {
        if (idx !== variantIdx) return v;
        const nextStock = { ...v.sizeStock, [sz]: clean };
        const hasAny = selectedSizes.some((s) => (nextStock[s] ?? 0) > 0);
        return { ...v, sizeStock: nextStock, inStock: hasAny };
      })
    );
  };

  const handleAiPhotoAutoSetup = async () => {
    const allPhotos = colorVariants.flatMap((v) =>
      FOUR_PHOTO_SLOTS.map((s) => v.slots[s.key]).filter((u): u is string =>
        Boolean(u)
      )
    );
    if (allPhotos.length === 0) {
      setProdFormError(
        'पहले नीचे किसी भी रंग के कम से कम 1 फ़ोटो (Front / Back / Side / Close-up) खींचें या अपलोड करें, फिर ऑटो-सेटअप दबाएँ!'
      );
      speakField(
        'seller-ai-need-photo',
        'कृपया पहले कम से कम एक फ़ोटो खींचें या अपलोड करें, फिर ए आई अपने आप सब भर देगा।'
      );
      return;
    }

    setAiMagicBusy(true);
    setProdFormError('');
    setAiMagicNote('🤖 ऑटो-सिस्टम फ़ोटो देखकर नाम, कैटेगरी, कीमत, रंग और साइज़ चार्ट तैयार कर रहा है...');
    try {
      const vision = await analyzeUploadedProductPhotosWithAi({
        photoUrls: allPhotos,
        availableCategories: availableCategories
          .filter((c) => c.id !== 'All')
          .map((c) => c.id),
        hintTitle: prodTitle.trim() || undefined,
        hintPrice: Number(prodPrice) > 0 ? Number(prodPrice) : undefined,
      });

      const matchedCat =
        availableCategories.find(
          (c) =>
            c.id.toLowerCase() === vision.primaryCategory.toLowerCase() ||
            c.label.toLowerCase() === vision.primaryCategory.toLowerCase()
        )?.id ||
        availableCategories.find((c) => c.id !== 'All')?.id ||
        'Fashion';

      const mappedChartKey = mapAiPresetToSizeChartKey(
        vision.sizePreset,
        vision.sizes || [],
        matchedCat,
        vision.title
      );
      const chart = COMPLETE_SIZE_CHARTS[mappedChartKey];
      const nextSizes =
        vision.sizes && vision.sizes.length >= 3
          ? vision.sizes
          : chart.sizes;

      const resolvedPrice = Math.max(99, Math.round(vision.sellingPrice || 499));
      const resolvedMrp = Math.max(
        resolvedPrice + 50,
        Math.round(vision.mrp || resolvedPrice * 1.45)
      );

      setProdTitle(vision.title.trim());
      setProdCategory(matchedCat);
      setProdPrice(String(resolvedPrice));
      setProdMrp(String(resolvedMrp));
      setSizeChartKey(mappedChartKey);
      setSelectedSizes(nextSizes);
      setSpecFabric(vision.fabric || '');
      setSpecFit(vision.fit || '');
      setSpecWashCare(vision.washCare || '');
      setProdHighlights(Array.isArray(vision.highlights) ? vision.highlights : []);
      setProdDesc(
        [vision.descriptionHindi, vision.descriptionEnglish]
          .filter(Boolean)
          .join('\n')
      );

      // Update first variant color from AI if it has photos or add detected colors
      const primaryDetected = vision.detectedColors?.[0];
      if (primaryDetected) {
        const chartMatch =
          findColorChartEntry(primaryDetected.name) ||
          findColorChartEntry(primaryDetected.hex);
        setColorVariants((prev) =>
          prev.map((v, idx) => {
            const nextStock: Record<string, number> = { ...v.sizeStock };
            nextSizes.forEach((sz) => {
              if (typeof nextStock[sz] !== 'number') nextStock[sz] = 0;
            });
            if (idx === 0) {
              return {
                ...v,
                name: chartMatch?.displayName || primaryDetected.name,
                hex: chartMatch?.hex || primaryDetected.hex || v.hex,
                sizeStock: nextStock,
              };
            }
            return { ...v, sizeStock: nextStock };
          })
        );
      }

      const successNote = `✅ स्मार्ट सिस्टम ने प्रोडक्ट भर दिया: "${vision.title}" · ${matchedCat} · ₹${resolvedPrice} (MRP ₹${resolvedMrp}) · ${chart.labelHi}`;
      setAiMagicNote(successNote);
      speakField(
        'seller-ai-magic-done',
        `बढ़िया! स्मार्ट सिस्टम ने नाम, ${resolvedPrice} रुपये कीमत, और ${chart.labelHi} का पूरा चार्ट भर दिया है। कृपया स्टॉक भरकर सबमिट करें।`,
        true
      );
    } catch (err) {
      setAiMagicNote('');
      setProdFormError(
        err instanceof Error
          ? err.message
          : 'फ़ोटो विश्लेषण में त्रुटि आई — कृपया नीचे से विवरण भरें।'
      );
    } finally {
      setAiMagicBusy(false);
    }
  };

  const handleHindiVoiceProductFill = (transcript: string) => {
    const parsed = parseHindiVoiceProductPrompt(transcript, availableCategories);
    if (parsed.title) setProdTitle(parsed.title);
    if (parsed.primaryCategory) setProdCategory(parsed.primaryCategory);
    if (parsed.price) setProdPrice(String(parsed.price));
    if (parsed.mrp) setProdMrp(String(parsed.mrp));
    setSizeChartKey(parsed.sizeChartKey);
    setSelectedSizes(parsed.sizes);
    setProdDesc(parsed.description);

    if (parsed.colors.length > 0) {
      setColorVariants((prev) => {
        const existingFirst = prev[0];
        const nextStock: Record<string, number> = {};
        parsed.sizes.forEach((sz) => {
          nextStock[sz] = 10;
        });
        return parsed.colors.map((entry, idx) => ({
          id: `sc-${entry.id}-${Date.now()}-${idx}`,
          name: entry.displayName,
          hex: entry.hex,
          inStock: true,
          slots: idx === 0 && existingFirst ? existingFirst.slots : {},
          sizeStock: { ...nextStock },
        }));
      });
      setActiveVariantIdx(0);
    }

    const msg = `🎙️ बोलकर भरा गया: "${parsed.title}"${parsed.price ? ` · ₹${parsed.price}` : ''} · ${parsed.colors.map((c) => c.nameHi).join(', ')}`;
    setAiMagicNote(msg);
    speakField(
      'seller-voice-fill-ok',
      `बहुत अच्छा! ${parsed.title || 'प्रोडक्ट'} और ${COMPLETE_SIZE_CHARTS[parsed.sizeChartKey].labelHi} भर दिया गया है।`,
      true
    );
  };

  const handleVoiceStockInAddForm = (transcript: string) => {
    const cmd = parseHindiVoiceStockCommand(
      transcript,
      colorVariants.map((c) => ({ name: c.name })),
      selectedSizes
    );
    if (!cmd) {
      showToast('🎙️ समझ नहीं आया — बोलें जैसे "काला XL आउट ऑफ स्टॉक करो" या "सभी इन स्टॉक करो"');
      return;
    }
    setColorVariants((prev) =>
      prev.map((v) => {
        const colorMatches =
          !cmd.targetColorName ||
          v.name.toLowerCase() === cmd.targetColorName.toLowerCase();
        if (!colorMatches) return v;
        const nextStock = { ...v.sizeStock };
        selectedSizes.forEach((sz) => {
          if (!cmd.targetSize || sz === cmd.targetSize) {
            nextStock[sz] =
              typeof cmd.qty === 'number'
                ? cmd.qty
                : cmd.inStock
                  ? Math.max(5, nextStock[sz] || 5)
                  : 0;
          }
        });
        const hasAny = selectedSizes.some((sz) => (nextStock[sz] ?? 0) > 0);
        return { ...v, sizeStock: nextStock, inStock: hasAny };
      })
    );
    const label = `${cmd.targetColorName || 'सभी रंग'} ${cmd.targetSize || 'सभी साइज़'} → ${
      typeof cmd.qty === 'number'
        ? `${cmd.qty} पीस`
        : cmd.inStock
          ? 'In Stock'
          : 'Out of Stock'
    }`;
    showToast(`🎙️ स्टॉक अपडेट: ${label}`);
    speakField('seller-voice-stock-done', `${label} कर दिया गया है।`, true);
  };

  const handleVoiceStockOnProductCard = (product: Product, transcript: string) => {
    const sizes = product.sizes?.length ? product.sizes : ['Free Size'];
    const cmd = parseHindiVoiceStockCommand(
      transcript,
      product.colors || [],
      sizes
    );
    if (!cmd) {
      showToast('🎙️ बोलें जैसे "काला L आउट ऑफ स्टॉक करो" या "सभी इन स्टॉक करो"');
      return;
    }
    const updatedColors = (product.colors || []).map((col) => {
      const colorMatches =
        cmd.type === 'all' ||
        !cmd.targetColorName ||
        col.name.toLowerCase() === cmd.targetColorName.toLowerCase();
      if (!colorMatches) return col;
      const nextStock = { ...(col.sizeStock || {}) };
      sizes.forEach((sz) => {
        if (cmd.type === 'all' || !cmd.targetSize || sz === cmd.targetSize) {
          nextStock[sz] =
            typeof cmd.qty === 'number'
              ? cmd.qty
              : cmd.inStock
                ? Math.max(5, nextStock[sz] || 5)
                : 0;
        }
      });
      const colorHasStock = sizes.some((sz) => (nextStock[sz] ?? 0) > 0);
      return { ...col, sizeStock: nextStock, inStock: colorHasStock };
    });
    const anyProductStock = updatedColors.some((c) => c.inStock !== false);
    onUpdateProduct(product.id, {
      inStock: anyProductStock,
      colors: updatedColors,
    });
    const label = `${cmd.targetColorName || 'सभी रंग'} ${cmd.targetSize || 'सभी साइज़'} → ${
      typeof cmd.qty === 'number'
        ? `${cmd.qty} पीस`
        : cmd.inStock
          ? 'In Stock'
          : 'Out of Stock'
    }`;
    showToast(`🎙️ ${product.title}: ${label}`);
    speakField('seller-card-voice-done', `${label} अपडेट हो गया।`, true);
  };

  const handleSubmitNewProduct = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSeller) return;
    setProdFormError('');

    const title = prodTitle.trim();
    const priceNum = Math.round(Number(prodPrice));
    const mrpNum = Math.round(Number(prodMrp)) || priceNum;

    // Collect photos across all color variants
    const firstAvailablePhoto =
      colorVariants
        .flatMap((v) => FOUR_PHOTO_SLOTS.map((s) => v.slots[s.key]))
        .find((u): u is string => Boolean(u)) || '';

    if (!firstAvailablePhoto) {
      setProdFormError(
        'कृपया कम से कम 1 रंग की साफ फ़ोटो (Front / Back / Side / Close-up) अपलोड करें।'
      );
      return;
    }
    if (title.length < 3) {
      setProdFormError(
        'कृपया प्रोडक्ट का पूरा नाम लिखें (या "फोटो से ऑटो-सेटअप" / "बोलकर भरें" दबाएँ)।'
      );
      return;
    }
    if (!Number.isFinite(priceNum) || priceNum <= 0) {
      setProdFormError('कृपया सही सेलिंग प्राइस (₹) दर्ज करें।');
      return;
    }

    const finalMrp = Math.max(mrpNum, priceNum);
    const discountPercent =
      finalMrp > priceNum
        ? Math.round(((finalMrp - priceNum) / finalMrp) * 100)
        : 0;
    const finalSizes = selectedSizes.length > 0 ? selectedSizes : ['Free Size'];

    const normalizedColors: ProductColorOption[] = colorVariants.map(
      (variant, idx) => {
        const photos: ProductAnglePhoto[] = [];
        FOUR_PHOTO_SLOTS.forEach((slot) => {
          const url = variant.slots[slot.key];
          if (url) {
            photos.push({
              id: `sp-ph-${idx}-${slot.key}-${Date.now()}`,
              label: slot.key,
              url,
            });
          }
        });
        const cover = photos[0]?.url || firstAvailablePhoto;
        const sizeStock: Record<string, number> = {};
        finalSizes.forEach((sz) => {
          const q = variant.sizeStock[sz];
          sizeStock[sz] = typeof q === 'number' ? Math.max(0, q) : 10;
        });
        const hasStock = finalSizes.some((sz) => (sizeStock[sz] ?? 0) > 0);
        return {
          id: variant.id || `c_${idx}_${Date.now()}`,
          name: variant.name,
          hex: variant.hex,
          inStock: variant.inStock && hasStock,
          image: cover,
          photos:
            photos.length > 0
              ? photos
              : [{ id: `sp-cov-${idx}`, label: 'Front', url: cover }],
          ...(variant.videoParts && variant.videoParts.length > 0
            ? { videoParts: reindexVideoParts(variant.videoParts) }
            : {}),
          sizeStock,
        };
      }
    );

    const allImages = Array.from(
      new Set([
        firstAvailablePhoto,
        ...normalizedColors.flatMap((c) => (c.photos || []).map((p) => p.url)),
      ])
    ).filter(Boolean);

    const overallInStock = normalizedColors.some((c) => c.inStock !== false);
    const submittedAt = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const newProduct: Product = {
      id: `sp_${activeSeller.id.slice(-6)}_${Date.now()}`,
      title,
      brand: activeSeller.shopName,
      primaryCategory:
        prodCategory ||
        availableCategories.find((c) => c.id !== 'All')?.id ||
        'Fashion',
      categories: [
        prodCategory ||
          availableCategories.find((c) => c.id !== 'All')?.id ||
          'Fashion',
      ],
      price: priceNum,
      mrp: finalMrp,
      discountPercent,
      rating: 0,
      reviewCount: 0,
      image: firstAvailablePhoto,
      images: allImages,
      ...(productVideoParts.length > 0
        ? {
            videoUrl: productVideoParts[0].url,
            videoParts: reindexVideoParts(productVideoParts),
          }
        : {}),
      artwork: 'shirt',
      accentColor: normalizedColors[0]?.hex || '#0F766E',
      sizes: finalSizes,
      colors: normalizedColors,
      specifications: {
        brandName: activeSeller.shopName,
        ...(specFabric ? { fabric: specFabric } : {}),
        ...(specFit ? { fit: specFit } : {}),
        ...(specWashCare ? { washCare: specWashCare } : {}),
      },
      description:
        prodDesc.trim() ||
        `Quality product supplied directly by ${activeSeller.shopName}, ${activeSeller.shopAddress}.`,
      highlights:
        prodHighlights.length > 0
          ? prodHighlights
          : [
              `Sold by ${activeSeller.shopName}`,
              'Verified Kasganj Local Seller',
              '4-Angle Color Photos & Verified Size Chart',
            ],
      deliveryDays: 'Same-day / Next-day (Kasganj)',
      inStock: overallInStock,
      createdAt: Date.now(),
      sellerId: activeSeller.id,
      sellerShopName: activeSeller.shopName,
      sellerShopAddress: activeSeller.shopAddress,
      sellerOwnerName: activeSeller.ownerName,
      sellerMobile: activeSeller.mobile,
      sellerCommissionPercent: resolveCommissionPercent(storeSettings, {
        sellerId: activeSeller.id,
        category: prodCategory,
        fallbackPercent: activeSeller.commissionPercent,
      }).percent,
      sellerApprovalStatus: 'pending',
      sellerSubmittedAt: submittedAt,
    };

    const suspiciousReason = analyzeSuspiciousSellerProduct({
      title,
      price: priceNum,
      mrp: finalMrp,
      description: prodDesc,
    });
    if (suspiciousReason) {
      // ऑटो-सुरक्षा अलर्ट: NEVER auto-block; immediately notify Owner and flag seller
      void dispatchAiSecurityAlert(
        {
          role: 'seller',
          userId: activeSeller.id,
          name: `${activeSeller.ownerName} (${activeSeller.shopName})`,
          mobile: activeSeller.mobile,
          reason: `संदिग्ध प्रोडक्ट लिस्टिंग: ${suspiciousReason}`,
          details: `Product ID: ${newProduct.id} | Price: ₹${priceNum} | MRP: ₹${finalMrp}`,
          severity: 'high',
          cooldownKey: `seller_susp_prod_${activeSeller.id}_${title.slice(0, 24)}`,
        },
        storeSettings
      );
    }

    const cleanNonBlob = (u?: string): string => {
      const s = String(u || '').trim();
      return s && !/^blob:/i.test(s) ? s : '';
    };
    const safeFirstPhoto = cleanNonBlob(firstAvailablePhoto);
    const safeAllImages = Array.from(
      new Set([
        safeFirstPhoto,
        ...normalizedColors.flatMap((c) => (c.photos || []).map((p) => cleanNonBlob(p.url))),
      ])
    ).filter(Boolean);
    const safeProductToSync: Product = {
      ...newProduct,
      image: safeFirstPhoto || safeAllImages[0] || '',
      images: safeAllImages,
      ...( {
        status: 'pending',
        photoUrl: safeFirstPhoto || safeAllImages[0] || undefined,
        imageUrl: safeFirstPhoto || safeAllImages[0] || undefined,
        photos: safeAllImages,
      } as Partial<Product>),
    };

    const saveResult = onAddProduct(safeProductToSync);
    if (saveResult && !saveResult.ok) {
      const errMsg =
        saveResult.error ||
        'Storage quota exceeded — कृपया बड़ी फ़ोटो हटाकर या कम फ़ोटो चुनकर दोबारा सेव करें।';
      setProdFormError(`⚠️ सेव नहीं हुआ: ${errMsg}`);
      showToast(`⚠️ "${newProduct.title}" सेव नहीं हुआ: ${errMsg}`);
      return;
    }

    // Always write directly to Firestore `products` with status "pending" & valid image URLs/storage
    void syncProductToCloud(safeProductToSync, 0).then((res) => {
      if (!res.ok) {
        showToast(
          `⚠️ "${newProduct.title}" local queue में सेव है, Firestore सिंक त्रुटि: ${res.error || 'write failed'}`
        );
      }
    });

    const queueCount =
      typeof saveResult?.queueCount === 'number'
        ? saveResult.queueCount
        : products.filter((p) => p.sellerApprovalStatus === 'pending').length + 1;

    setProdTitle('');
    setProdMrp('');
    setProdPrice('');
    setSizeChartKey('adults_topwear');
    const resetSizes = [...COMPLETE_SIZE_CHARTS.adults_topwear.sizes.slice(1, 6)];
    setSelectedSizes(resetSizes);
    setColorVariants(createInitialColorVariants(resetSizes));
    setActiveVariantIdx(0);
    setProductVideoParts([]);
    setProdDesc('');
    setProdHighlights([]);
    setSpecFabric('');
    setSpecFit('');
    setSpecWashCare('');
    setAiMagicNote('');
    setShowAddForm(false);
    showToast(
      `✅ "${newProduct.title}" सेव हो गया! Pending Queue: ${queueCount} प्रोडक्ट मंज़ूरी के लिए हैं।`
    );
    speakField(
      'seller-prod-submitted',
      'बहुत बढ़िया! आपका प्रोडक्ट सेव हो गया है। ओनर की मंज़ूरी मिलते ही यह स्टोर पर लाइव हो जाएगा।',
      true
    );
  };

  const handleToggleProductStock = (product: Product) => {
    const nextInStock = !product.inStock;
    const updatedColors = (product.colors || []).map((col) => {
      const nextSizeStock: Record<string, number> = {};
      (product.sizes || ['Free Size']).forEach((sz) => {
        nextSizeStock[sz] = nextInStock
          ? Math.max(1, col.sizeStock?.[sz] || 5)
          : 0;
      });
      return { ...col, inStock: nextInStock, sizeStock: nextSizeStock };
    });
    onUpdateProduct(product.id, {
      inStock: nextInStock,
      colors: updatedColors,
    });
    showToast(
      nextInStock
        ? `✅ "${product.title}" अब In Stock है।`
        : `⏸️ "${product.title}" को Out of Stock कर दिया गया।`
    );
  };

  const handleSaveQuickEdit = (product: Product) => {
    const nextTitle = editTitleVal.trim() || product.title;
    const nextPrice = Math.round(Number(editPriceVal));
    const nextMrp = Math.max(nextPrice, Math.round(Number(editMrpVal)) || nextPrice);
    const nextStock = Math.max(0, Math.round(Number(editStockVal) || 0));
    if (nextTitle.length < 3) {
      showToast('⚠️ कृपया सही प्रोडक्ट नाम दर्ज करें।');
      return;
    }
    if (!Number.isFinite(nextPrice) || nextPrice <= 0) {
      showToast('⚠️ सही कीमत दर्ज करें।');
      return;
    }
    const discountPercent =
      nextMrp > nextPrice
        ? Math.round(((nextMrp - nextPrice) / nextMrp) * 100)
        : 0;
    const sizes = product.sizes?.length ? product.sizes : ['Free Size'];
    const colorCount = Math.max(1, product.colors?.length || 1);
    const perSize =
      nextStock === 0
        ? 0
        : Math.max(1, Math.ceil(nextStock / (sizes.length * colorCount)));
    const nextPrimaryImage = editPhotos[0] || product.image;
    const nextImagesList =
      editPhotos.length > 0 ? editPhotos : product.images || (product.image ? [product.image] : []);

    const updatedColors = (product.colors || []).map((col, idx) => {
      const nextSizeStock: Record<string, number> = {};
      sizes.forEach((sz) => {
        nextSizeStock[sz] = perSize;
      });
      if (idx === 0 && editPhotos.length > 0) {
        return {
          ...col,
          inStock: nextStock > 0,
          sizeStock: nextSizeStock,
          image: nextPrimaryImage,
          photos: editPhotos.map((url, pIdx) => ({
            id: col.photos?.[pIdx]?.id || `edit-photo-${pIdx + 1}`,
            label: FOUR_PHOTO_SLOTS[pIdx]?.shortLabel || `Photo ${pIdx + 1}`,
            url,
          })),
        };
      }
      return { ...col, inStock: nextStock > 0, sizeStock: nextSizeStock };
    });

    // Re-trigger Owner approval whenever Price or Title changes (or if previously rejected)
    const priceOrTitleChanged =
      nextPrice !== product.price ||
      nextTitle.trim() !== product.title.trim();
    const nextStatus =
      priceOrTitleChanged || product.sellerApprovalStatus === 'rejected'
        ? 'pending'
        : product.sellerApprovalStatus;

    const cleanEditUrl = (u?: string): string => {
      const s = String(u || '').trim();
      return s && !/^blob:/i.test(s) ? s : '';
    };
    const safeEditPrimary =
      cleanEditUrl(nextPrimaryImage) ||
      nextImagesList.map(cleanEditUrl).find(Boolean) ||
      '';
    const safeEditImages = nextImagesList.map(cleanEditUrl).filter(Boolean);
    const editUpdates: Partial<Product> = {
      title: nextTitle,
      price: nextPrice,
      mrp: nextMrp,
      discountPercent,
      inStock: nextStock > 0,
      image: safeEditPrimary,
      images: safeEditImages,
      colors: updatedColors,
      sellerApprovalStatus: nextStatus,
      ...(nextStatus === 'pending'
        ? {
            sellerRejectionReason: undefined,
            sellerSubmittedAt: new Date().toLocaleString('en-IN', {
              day: '2-digit',
              month: 'short',
              hour: '2-digit',
              minute: '2-digit',
            }),
          }
        : {}),
      ...({
        status: nextStatus || 'pending',
        photoUrl: safeEditPrimary || undefined,
        imageUrl: safeEditPrimary || undefined,
        photos: safeEditImages,
      } as Partial<Product>),
    };
    onUpdateProduct(product.id, editUpdates);
    void syncProductToCloud({ ...product, ...editUpdates }).then((res) => {
      if (!res.ok) {
        showToast(
          `⚠️ "${nextTitle}" Firestore अपडेट त्रुटि: ${res.error || 'write failed'}`
        );
      }
    });
    setEditingProdId(null);
    showToast(
      priceOrTitleChanged
        ? '⏳ नाम या कीमत बदली गई है — यह प्रोडक्ट फिर से ओनर की मंज़ूरी (Pending Approval) में भेज दिया गया है।'
        : '✅ प्रोडक्ट विवरण व फ़ोटो अपडेट हो गईं!'
    );
  };

  const handleAcceptOrder = async (order: StoreOrder) => {
    if (!activeSeller) return;
    setBusyOrderId(order.orderId);
    const acceptedAt = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    const prevEntry = order.sellerPickupReady?.[activeSeller.id];
    const nextMap: NonNullable<StoreOrder['sellerPickupReady']> = {
      ...(order.sellerPickupReady || {}),
      [activeSeller.id]: {
        accepted: true,
        acceptedAt,
        ready: Boolean(prevEntry?.ready),
        readyAt: prevEntry?.readyAt || '',
        shopName: activeSeller.shopName,
        shopAddress: activeSeller.shopAddress,
        sellerMobile: activeSeller.mobile,
      },
    };
    const trackingNote = `✅ ${activeSeller.shopName} ने ऑर्डर स्वीकार किया — पैकिंग शुरू है`;
    await updateOrderSellerPickupReadyInCloud(
      order.orderId,
      nextMap,
      acceptedAt,
      trackingNote
    );
    onOrderSellerPickupUpdated?.(order.orderId, nextMap, acceptedAt, trackingNote);
    setBusyOrderId(null);
    showToast(`✅ ऑर्डर ${order.orderId} स्वीकार कर लिया गया! अब पैकिंग करके पैक तैयार दबाएं।`);
  };

  const handleMarkReadyForPickup = async (order: StoreOrder) => {
    if (!activeSeller) return;
    setBusyOrderId(order.orderId);
    const readyAt = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    const prevEntry = order.sellerPickupReady?.[activeSeller.id];
    const nextMap: NonNullable<StoreOrder['sellerPickupReady']> = {
      ...(order.sellerPickupReady || {}),
      [activeSeller.id]: {
        accepted: true,
        acceptedAt: prevEntry?.acceptedAt || readyAt,
        ready: true,
        readyAt,
        shopName: activeSeller.shopName,
        shopAddress: activeSeller.shopAddress,
        sellerMobile: activeSeller.mobile,
      },
    };
    const trackingNote = `📦 ${activeSeller.shopName} पर पार्सल पैक तैयार है (Ready for Pickup)`;
    await updateOrderSellerPickupReadyInCloud(
      order.orderId,
      nextMap,
      readyAt,
      trackingNote
    );
    onOrderSellerPickupUpdated?.(order.orderId, nextMap, readyAt, trackingNote);
    setBusyOrderId(null);
    showToast(
      `📦 ऑर्डर ${order.orderId} पिकअप के लिए तैयार मार्क हो गया! ओनर व डिलीवरी बॉय को सूचना मिल गई है।`
    );
  };

  // LOADING SCREEN
  if (checkingSession) {
    return (
      <div className="min-h-screen bg-[#F0FDFA] flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-teal-900">
          <Loader2 className="w-8 h-8 animate-spin text-teal-700" />
          <p className="text-sm font-bold">ZivkoShop Seller पोर्टल लोड हो रहा है...</p>
        </div>
      </div>
    );
  }

  // SELLER LOGIN / NEW SELLER KYC SCREEN
  if (!activeSeller) {
    if (showKycRegistration) {
      return (
        <SellerKycRegistration
          storeSettings={storeSettings}
          onBackToLogin={() => {
            setShowKycRegistration(false);
            setAuthError('');
          }}
          onSubmitted={onSellerKycSubmitted}
          onAutoActivated={(activated) => {
            onSellerAutoActivated?.(activated);
            setShowKycRegistration(false);
            setActiveSeller({
              id: activated.id,
              shopName: activated.shopName,
              ownerName: activated.ownerName,
              mobile: activated.mobile,
              shopAddress: activated.shopAddress,
              commissionPercent: activated.commissionPercent,
              pinVersion: activated.pinVersion,
            });
            showToast(
              `🤖✅ स्मार्ट सत्यापित! ${activated.shopName} अब चालू हो गई है — आप तुरंत प्रोडक्ट जोड़ सकते हैं।`
            );
          }}
        />
      );
    }

    return (
      <div className="min-h-screen bg-gradient-to-b from-[#0F766E] via-[#115E59] to-[#134E4A] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl bg-white text-slate-900 shadow-2xl border border-teal-100 overflow-hidden">
          <div className="bg-gradient-to-r from-[#0F766E] to-[#0D9488] px-6 py-5 text-white text-center space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-teal-100">
                🏪 Seller Portal
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                <PWAInstallButton
                  shopName="ZivkoShop Seller"
                  buttonLabel="ऐप इंस्टॉल करें"
                  className="bg-[#FFE500] hover:bg-yellow-300 text-slate-950 border-yellow-300 shadow-sm min-h-[36px]"
                />
                <HindiVoiceToggleButton tone="dark" compact />
              </div>
            </div>
            <div className="w-14 h-14 mx-auto rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center">
              <Store className="w-8 h-8 text-[#FFE500]" />
            </div>
            <h1 className="font-display font-extrabold text-xl sm:text-2xl">
              ZivkoShop Seller — दुकानदार पोर्टल
            </h1>
            <p className="text-xs text-teal-100">
              ZivkoShop Partner Shop Login (Kasganj)
            </p>
          </div>

          <form onSubmit={handleSellerLogin} className="p-6 space-y-4">
            {authError && (
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{authError}</span>
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-extrabold text-slate-700">
                  📱 रजिस्टर्ड मोबाइल नंबर (वैकल्पिक — केवल PIN से भी खोलें)
                </label>
                <FieldVoiceButton
                  fieldKey="seller-login-mobile"
                  text="यहाँ अपना रजिस्टर्ड 10 अंकों का मोबाइल नंबर लिखें, या इसे खाली छोड़कर सीधे सेलर पिन दर्ज करें।"
                />
              </div>
              <div className="relative">
                <Phone className="w-4 h-4 text-teal-600 absolute left-3 top-1/2 -translate-y-1/2" />
                <span className="absolute left-8 top-1/2 -translate-y-1/2 text-xs font-mono font-extrabold text-slate-500">
                  +91
                </span>
                <input
                  type="tel"
                  inputMode="tel"
                  maxLength={16}
                  value={mobileInput}
                  onFocus={() =>
                    speakField(
                      'seller-login-mobile',
                      'यहाँ अपना रजिस्टर्ड 10 अंकों का मोबाइल नंबर लिखें, या इसे खाली छोड़कर सीधे पिन से खोलें।'
                    )
                  }
                  onChange={(e) => {
                    setMobileInput(normalizePhoneIndiaDigits(e.target.value));
                    setAuthError('');
                  }}
                  placeholder="9876543210 (Optional)"
                  className="w-full h-12 pl-16 pr-4 rounded-xl bg-slate-50 border-2 border-slate-200 focus:border-teal-600 focus:bg-white font-mono font-bold text-base text-slate-900 focus:outline-none"
                />
              </div>
              <p className="mt-1 text-[10px] font-bold text-slate-500">
                ℹ️ सीधा SMS OTP अभी वैकल्पिक/पेंडिंग है — कोई SMS शुल्क नहीं कटता। PIN या मुफ़्त Gmail OTP से तुरंत लॉगिन करें।
              </p>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-extrabold text-slate-700">
                  🔐 आपका Seller PIN (4 से 6 अंक)
                </label>
                <FieldVoiceButton
                  fieldKey="seller-login-pin"
                  text="यहाँ अपना 4 से 6 अंकों का गुप्त सेलर पिन दर्ज करें और पोर्टल खोलें बटन दबाएं।"
                />
              </div>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-teal-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={pinInput}
                  onFocus={() =>
                    speakField(
                      'seller-login-pin',
                      'यहाँ अपना 4 से 6 अंकों का सेलर पिन दर्ज करें।'
                    )
                  }
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setPinInput(cleaned);
                    setAuthError('');
                    const cleanMob = mobileInput.replace(/\D/g, '').slice(-10);
                    if (
                      cleaned === '445566' &&
                      !authBusy &&
                      (cleanMob.length === 0 || cleanMob.length === 10)
                    ) {
                      void verifyAndOpenSeller(cleanMob, cleaned);
                    }
                  }}
                  placeholder="••••••"
                  className="w-full h-12 pl-10 pr-4 rounded-xl bg-slate-50 border-2 border-slate-200 focus:border-teal-600 focus:bg-white font-mono font-black text-xl tracking-[0.35em] text-slate-900 focus:outline-none"
                />
              </div>
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowGmailRecovery((v) => !v);
                    setRecoveryError('');
                  }}
                  className="text-[11px] font-extrabold text-teal-800 hover:text-teal-950 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {showGmailRecovery
                      ? 'Gmail OTP रिकवरी / लॉगिन छुपाएँ ▲'
                      : 'Gmail OTP रिकवरी / लॉगिन (वैकल्पिक) ▼'}
                  </span>
                </button>
                {showGmailRecovery && (
                  <div className="mt-2 p-2.5 rounded-xl bg-teal-50/60 border border-teal-200 space-y-2">
                    <div className="flex flex-wrap gap-1.5">
                      <input
                        type="email"
                        value={recoveryGmail}
                        onChange={(e) => {
                          setRecoveryGmail(e.target.value);
                          setRecoveryError('');
                          setRecoveryOtpSent(false);
                          setRecoveryPreviewCode('');
                        }}
                        placeholder="yourname@gmail.com (वैकल्पिक)"
                        className="flex-1 min-w-[165px] h-10 px-3 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                      />
                      <button
                        type="button"
                        disabled={
                          recoverySending ||
                          recoveryCooldown > 0 ||
                          !recoveryGmail.trim()
                        }
                        onClick={() => void handleSendLoginGmailOtp()}
                        className="min-h-[40px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {recoverySending ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Mail className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {recoveryCooldown > 0
                            ? `${recoveryCooldown}s`
                            : 'OTP भेजें'}
                        </span>
                      </button>
                    </div>
                    {recoveryError && (
                      <p className="text-[11px] font-bold text-red-700">
                        ⚠️ {recoveryError}
                      </p>
                    )}
                    {recoveryStatusMsg && (
                      <p className="text-[11px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2 py-1">
                        ✅ {recoveryStatusMsg}
                      </p>
                    )}
                    {recoveryOtpSent && (
                      <div className="space-y-1.5">
                        {recoveryPreviewCode && (
                          <div className="flex items-center justify-between gap-2 text-[11px] font-extrabold text-teal-900">
                            <span>🔐 प्रीव्यू OTP (5 मिनट):</span>
                            <span className="px-2 py-0.5 rounded bg-teal-800 text-white font-mono tracking-[0.2em]">
                              {recoveryPreviewCode}
                            </span>
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5">
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={6}
                            value={recoveryOtpInput}
                            onChange={(e) => {
                              setRecoveryOtpInput(
                                e.target.value.replace(/\D/g, '').slice(0, 6)
                              );
                              setRecoveryError('');
                            }}
                            placeholder="6-अंक OTP"
                            className="flex-1 min-w-[120px] h-10 px-3 rounded-lg bg-white border border-teal-300 font-mono font-black text-sm tracking-[0.25em] text-center text-slate-900 focus:outline-none focus:border-teal-600"
                          />
                          <button
                            type="button"
                            disabled={
                              recoveryVerifying ||
                              recoveryOtpInput.length !== 6
                            }
                            onClick={() => void handleVerifyLoginGmailOtp()}
                            className="min-h-[40px] px-3.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                          >
                            {recoveryVerifying ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>OTP सत्यापित करें</span>
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="pt-1.5 border-t border-teal-200/70 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10px] font-bold text-slate-600">
                        ईमेल देरी से मिले? Spam/Promotions जांचें या:
                      </span>
                      <button
                        type="button"
                        disabled={tgBackupBusy || tgBackupCooldown > 0}
                        onClick={() => void handleRequestLoginTelegramBackup()}
                        className="min-h-[30px] px-2.5 rounded-lg bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 text-slate-800 text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                      >
                        {tgBackupBusy ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <MessageCircle className="w-3 h-3 text-teal-700" />
                        )}
                        <span>
                          {tgBackupCooldown > 0
                            ? `Telegram (${tgBackupCooldown}s)`
                            : 'Telegram बैकअप अलर्ट'}
                        </span>
                      </button>
                    </div>
                    {tgBackupStatus && (
                      <p className="text-[10px] font-bold text-teal-900 bg-white border border-teal-200 rounded-lg px-2 py-1">
                        🔔 {tgBackupStatus}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="w-full min-h-[48px] rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white font-display font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-md cursor-pointer"
            >
              {authBusy ? (
                <Loader2 className="w-5 h-5 animate-spin" />
              ) : (
                <Lock className="w-4 h-4" />
              )}
              <span>दुकानदार पोर्टल खोलें (Unlock Shop)</span>
            </button>

            {/* New Seller Live Camera KYC Entry Point */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-slate-500">
                  क्या आप नए दुकानदार हैं? अपनी दुकान ZivkoShop से जोड़ें:
                </p>
                <FieldVoiceButton
                  fieldKey="seller-login-new-kyc"
                  text="अगर आप नए दुकानदार हैं, तो नया दुकानदार रजिस्ट्रेशन बटन दबाकर लाइव कैमरे से 1 मिनट में अपनी दुकान जोड़ें।"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  setAuthError('');
                  speakField(
                    'seller-open-kyc',
                    'नए दुकानदार के वाई सी फॉर्म खुल रहा है।'
                  );
                  setShowKycRegistration(true);
                }}
                className="w-full min-h-[48px] px-4 rounded-xl bg-amber-50 hover:bg-amber-100 border-2 border-amber-300 text-amber-950 font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <UserPlus className="w-4 h-4 text-teal-700 shrink-0" />
                <span>🆕 नया दुकानदार रजिस्ट्रेशन (New Seller KYC)</span>
              </button>
            </div>

            <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={onExit}
                className="text-slate-500 hover:text-slate-800 font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>स्टोर पर वापस जाएं</span>
              </button>
              <span className="text-[11px] font-semibold text-teal-700 inline-flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Server Verified</span>
              </span>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
              <button
                type="button"
                onClick={() => setLegalModalTab('privacy')}
                className="font-bold text-teal-700 hover:underline cursor-pointer"
              >
                Privacy Policy (गोपनीयता नीति)
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setLegalModalTab('terms')}
                className="font-semibold hover:text-slate-800 hover:underline cursor-pointer"
              >
                Terms
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setLegalModalTab('refund')}
                className="font-semibold hover:text-slate-800 hover:underline cursor-pointer"
              >
                Refund Policy
              </button>
            </div>
          </form>
        </div>

        {legalModalTab && (
          <LegalPolicyPage
            activeTab={legalModalTab}
            storeSettings={storeSettings}
            isOverlay={true}
            onChangeTab={setLegalModalTab}
            onClose={() => setLegalModalTab(null)}
          />
        )}
      </div>
    );
  }

  // AUTHENTICATED SELLER DASHBOARD
  const pendingCount = myProducts.filter(
    (p) => p.sellerApprovalStatus === 'pending'
  ).length;
  const liveCount = myProducts.filter(
    (p) => p.sellerApprovalStatus === 'approved' || !p.sellerApprovalStatus
  ).length;
  const unreadyOrdersCount = myOrders.filter(
    ({ order }) =>
      order.status !== 'Delivered' &&
      order.status !== 'Cancelled' &&
      !order.sellerPickupReady?.[activeSeller.id]?.ready
  ).length;

  return (
    <div className="min-h-screen bg-[#F0FDFA] text-slate-900 pb-10">
      {isAdminInspectMode && (
        <div className="sticky top-0 z-50 bg-[#3E2723] text-white px-4 py-2.5 shadow-md">
          <div className="max-w-4xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs sm:text-sm font-extrabold">
              🛡️ एडमिन मोड: {activeSeller.shopName} (सेलर PIN सुरक्षित व अपरिवर्तित)
            </p>
            <button
              type="button"
              onClick={() => {
                onAdminInspectAction?.('exit_inspect', activeSeller.shopName);
                onExit();
              }}
              className="min-h-[36px] px-3.5 rounded-lg bg-[#FFE500] hover:bg-amber-300 text-[#231713] text-xs font-extrabold cursor-pointer touch-manipulation"
            >
              ← एडमिन में वापस
            </button>
          </div>
        </div>
      )}
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-gradient-to-r from-[#0F766E] to-[#115E59] text-white shadow-md">
        <div className="max-w-4xl mx-auto px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Store className="w-5 h-5 text-[#FFE500] shrink-0" />
              <h1 className="font-display font-extrabold text-base sm:text-lg truncate">
                {activeSeller.shopName}
              </h1>
            </div>
            <p className="text-[11px] text-teal-100 truncate">
              {activeSeller.ownerName} · {activeSeller.mobile} · कमीशन:{' '}
              {activeSeller.commissionPercent}%
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            <PWAInstallButton
              shopName="ZivkoShop Seller"
              buttonLabel="ऐप इंस्टॉल करें"
              className="bg-[#FFE500] hover:bg-yellow-300 text-slate-950 border-yellow-300 shadow-sm min-h-[38px]"
            />
            <TestRingtoneButton compact tone="dark" />
            <HindiVoiceToggleButton tone="dark" compact />
            <button
              type="button"
              onClick={handleLogout}
              className="min-h-[38px] px-3 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>लॉगआउट</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-4xl mx-auto px-3 pb-3 flex items-center gap-2 overflow-x-auto no-scrollbar">
          {[
            {
              id: 'products' as const,
              label: `📦 मेरा सामान (${myProducts.length})`,
              voice: 'मेरा सामान टैब खुला है। यहाँ नया प्रोडक्ट जोड़ें या स्टॉक और कीमत बदलें।',
              icon: Package,
            },
            {
              id: 'orders' as const,
              label: `🛍️ मेरे ऑर्डर (${myOrders.length})`,
              voice: 'मेरे ऑर्डर टैब खुला है। ग्राहक का ऑर्डर पैक करके पैक तैयार है बटन दबाएं।',
              icon: ShoppingBag,
              badge: unreadyOrdersCount,
            },
            {
              id: 'returns' as const,
              label: `🔄 वापसी (${myReturnOrders.length})`,
              voice: 'वापसी टैब खुला है। यहाँ ग्राहक के रिटर्न और एक्सचेंज अनुरोध दिखते हैं।',
              icon: RotateCcw,
            },
            {
              id: 'payouts' as const,
              label: `💰 वापसी और हिसाब (${formatINR(payoutStats.netPayable)})`,
              voice: 'पेआउट हिसाब टैब खुला है। यहाँ आपकी कुल बिक्री, कमीशन और शुद्ध कमाई दिखती है।',
              icon: IndianRupee,
            },
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  speakField(`seller-tab-${tab.id}`, tab.voice);
                }}
                className={`min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active
                    ? 'bg-white text-teal-900 shadow-sm'
                    : 'bg-white/15 text-white hover:bg-white/25'
                }`}
              >
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#FFE500] text-slate-900 text-[10px] font-black">
                    {tab.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-3.5 sm:px-4 pt-4 space-y-4">
        {/* Toast Banner */}
        {toastMsg && (
          <div className="p-3 rounded-xl bg-teal-900 text-white text-xs sm:text-sm font-bold shadow-md flex items-center justify-between gap-2">
            <span>{toastMsg}</span>
            <button
              type="button"
              onClick={() => setToastMsg('')}
              className="text-teal-200 font-black px-1.5 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* Top Dashboard Summary: Shop Address + 4 Live KPIs */}
        <section className="rounded-2xl bg-white border border-teal-200 p-3.5 sm:p-4 space-y-3 shadow-2xs">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-slate-700 font-semibold">
              <MapPin className="w-4 h-4 text-teal-700 shrink-0" />
              <span>पिकअप पता: {activeSeller.shopAddress}</span>
            </div>
            {pendingCount > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-extrabold">
                ⏳ मंज़ूरी बाकी: {pendingCount}
              </span>
            )}
          </div>

          {/* Flexible Shop Photo / Banner Upload (Gallery, 3D/Poster, or Camera) */}
          <div className="p-2.5 sm:p-3 rounded-xl bg-teal-50/75 border border-teal-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-12 h-12 rounded-xl bg-white border border-teal-200 overflow-hidden shrink-0 flex items-center justify-center">
                {storeSettings.sellerShopPhotos?.[activeSeller.id] ? (
                  <img
                    src={storeSettings.sellerShopPhotos[activeSeller.id]}
                    alt={activeSeller.shopName}
                    className="w-full h-full object-cover"
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <Store className="w-5 h-5 text-teal-700" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-teal-950 truncate">
                  🏪 मेरी दुकान की फ़ोटो / बैनर (Shop Photo)
                </p>
                <p className="text-[11px] font-semibold text-slate-600">
                  गैलरी, 3D पोस्टर, डाउनलोड इमेज या कैमरे से अपलोड करें
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <label className="min-h-[36px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer shadow-xs">
                {shopPhotoBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ImagePlus className="w-3.5 h-3.5" />
                )}
                <span>गैलरी / फ़ाइलें (3D/पोस्टर)</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(ev) => void handleShopPhotoUpload(ev)}
                />
              </label>
              <label className="min-h-[36px] px-2.5 rounded-xl bg-white hover:bg-slate-100 border border-teal-300 text-teal-900 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer">
                <Camera className="w-3.5 h-3.5" />
                <span>कैमरा</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(ev) => void handleShopPhotoUpload(ev)}
                />
              </label>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200">
              <p className="text-[11px] font-bold text-teal-800">
                आज के ऑर्डर (Today)
              </p>
              <p className="font-display font-black text-lg text-teal-950 mt-0.5 tabular-nums">
                {todaysOrdersCount}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
              <p className="text-[11px] font-bold text-emerald-800">
                लाइव सामान (Live)
              </p>
              <p className="font-display font-black text-lg text-emerald-900 mt-0.5 tabular-nums">
                {liveCount}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] font-bold text-slate-600">
                कुल बिक्री (Total Sales)
              </p>
              <p className="font-display font-black text-lg text-slate-900 mt-0.5 tabular-nums">
                {formatINR(payoutStats.deliveredGross + payoutStats.processingGross)}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-emerald-600 text-white">
              <p className="text-[11px] font-bold text-emerald-100">
                नेट पेआउट (Net Payout)
              </p>
              <p className="font-display font-black text-lg text-white mt-0.5 tabular-nums">
                {formatINR(payoutStats.netPayable)}
              </p>
            </div>
          </div>
        </section>

        {/* TAB 1: MY PRODUCTS + ADD PRODUCT */}
        {activeTab === 'products' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display font-extrabold text-base sm:text-lg text-slate-900">
                📦 मेरा सामान (My Products — {myProducts.length})
              </h2>
              <button
                type="button"
                onClick={() => setShowAddForm((prev) => !prev)}
                className="min-h-[42px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {showAddForm ? 'फ़ॉर्म छिपाएँ' : '+ नया प्रोडक्ट जोड़ें'}
                </span>
              </button>
            </div>

            {showAddForm && (
              <form
                onSubmit={handleSubmitNewProduct}
                className="p-4 sm:p-5 rounded-2xl bg-white border-2 border-teal-300 shadow-sm space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-extrabold text-sm sm:text-base text-teal-950">
                    ➕ नया प्रोडक्ट अपलोड करें (ऑटो-सिस्टम · 10+ रंग · 4 फ़ोटो प्रति रंग)
                  </h3>
                  <FieldVoiceButton
                    fieldKey="seller-add-form-intro"
                    label="पूरा गाइड सुनें"
                    text="बिना टाइप किए प्रोडक्ट डालने के लिए पहले फोटो खींचें और स्मार्ट ऑटो सेटअप दबाएं, या बोलकर प्रोडक्ट भरें बटन दबाकर हिंदी में नाम, रंग और कीमत बोल दें।"
                  />
                </div>

                {/* Zero-Typing Hindi Auto-System Action Bar */}
                <div className="p-3.5 rounded-2xl bg-gradient-to-r from-teal-900 via-[#0F766E] to-emerald-800 text-white space-y-2.5 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-display font-extrabold text-xs sm:text-sm flex items-center gap-1.5">
                        <Bot className="w-4 h-4 text-[#FFE500]" />
                        <span>ऑटो-सिस्टम स्मार्ट सेटअप (बोलें या फ़ोटो खींचें)</span>
                      </p>
                      <p className="text-[11px] text-teal-100 mt-0.5">
                        ऑटो-सिस्टम अपने आप नाम, कैटेगरी, सही MRP/छूट, Kids/Adults साइज़ चार्ट और कलर भर देगा!
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={aiMagicBusy}
                      onClick={() => void handleAiPhotoAutoSetup()}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl bg-[#FFE500] hover:bg-yellow-300 disabled:opacity-60 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 shadow cursor-pointer"
                    >
                      {aiMagicBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4" />
                      )}
                      <span>📸 फ़ोटो से ऑटो-सेटअप (Auto-Fill)</span>
                    </button>

                    <HindiVoiceMicButton
                      label="🎙️ बोलकर प्रोडक्ट भरें (Hindi Voice)"
                      promptSpeech="अपने सामान का नाम, रंग और कीमत हिंदी में बोलें। जैसे बच्चों की काली जैकेट 599 रुपये।"
                      className="min-h-[42px] px-3.5 text-xs bg-white text-slate-950 border-white hover:bg-teal-50"
                      onTranscript={(transcript, isFinal) => {
                        if (isFinal) handleHindiVoiceProductFill(transcript);
                      }}
                      onUnsupportedOrError={(msg) => setProdFormError(msg)}
                    />
                  </div>

                  {aiMagicNote && (
                    <p className="p-2 rounded-xl bg-white/15 border border-white/25 text-xs font-extrabold text-[#FFE500]">
                      {aiMagicNote}
                    </p>
                  )}
                </div>

                {prodFormError && (
                  <p className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-bold">
                    ⚠️ {prodFormError}
                  </p>
                )}

                {/* STEP 1: FULL 24-COLOR CHART + 4 PHOTO SLOTS PER COLOR */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-teal-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-extrabold text-teal-950 flex items-center gap-1.5">
                      <Palette className="w-4 h-4 text-teal-700" />
                      <span>
                        1. 🎨 पूरा कलर चार्ट (24 रंग) व हर रंग की 4 फ़ोटो (Front, Back, Side, Close-up)
                      </span>
                    </p>
                    <FieldVoiceButton
                      fieldKey="seller-color-chart-help"
                      text="ऊपर चार्ट में से उपलब्ध रंग चुनें, और नीचे चुने हुए रंग की सामने, पीछे, बगल और पास की 4 फ़ोटो खींचें या गैलरी से लगाएं।"
                    />
                  </div>

                  {/* All 24 Color Swatches Grid */}
                  <div className="flex flex-wrap gap-1.5">
                    {FULL_COLOR_CHART.map((entry) => {
                      const matchedIdx = colorVariants.findIndex(
                        (v) =>
                          v.name.toLowerCase() === entry.displayName.toLowerCase() ||
                          v.name.toLowerCase() === entry.nameEn.toLowerCase()
                      );
                      const isAdded = matchedIdx >= 0;
                      const isActive = matchedIdx === safeActiveVariantIdx;
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => handleToggleColorChartSwatch(entry)}
                          className={`min-h-[34px] px-2.5 py-1 rounded-xl border text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                            isActive
                              ? 'bg-teal-800 text-white border-teal-900 shadow-xs'
                              : isAdded
                                ? 'bg-teal-50 text-teal-950 border-teal-400'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-teal-400'
                          }`}
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-black/25 shrink-0"
                            style={getColorSwatchStyle({
                              name: entry.displayName,
                              hex: entry.hex,
                            })}
                          />
                          <span>{entry.displayName}</span>
                          {isAdded && (
                            <Check className="w-3 h-3 shrink-0" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* 1-Click 10-Color x 4-Photo Generator + Custom Color */}
                  <div className="p-2.5 rounded-xl bg-teal-50/90 border border-teal-200 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const srcSlots = activeColorVariant?.slots || {};
                        const fallbackPhoto =
                          srcSlots.Front ||
                          srcSlots.Back ||
                          srcSlots.Side ||
                          srcSlots['Close-up'] ||
                          colorVariants
                            .map(
                              (v) =>
                                v.slots.Front ||
                                v.slots.Back ||
                                v.slots.Side ||
                                v.slots['Close-up']
                            )
                            .find(Boolean) ||
                          '';
                        if (!fallbackPhoto) {
                          setProdFormError(
                            'पहले कम से कम 1 मुख्य फ़ोटो (Front) अपलोड करें, फिर 10 रंग × 4 फ़ोटो जनरेटर चलाएं।'
                          );
                          return;
                        }
                        const presetSlots: Partial<Record<FourPhotoSlotKey, string>> = {
                          Front: srcSlots.Front || fallbackPhoto,
                          Back: srcSlots.Back || fallbackPhoto,
                          Side: srcSlots.Side || fallbackPhoto,
                          'Close-up': srcSlots['Close-up'] || fallbackPhoto,
                        };
                        const topTen = FULL_COLOR_CHART.slice(0, 10);
                        setColorVariants((prev) => {
                          const existingMap = new Map(
                            prev.map((v) => [v.name.toLowerCase(), v])
                          );
                          const next: SellerColorVariantDraft[] = prev.map((v) => ({
                            ...v,
                            slots: {
                              Front: v.slots.Front || presetSlots.Front,
                              Back: v.slots.Back || presetSlots.Back,
                              Side: v.slots.Side || presetSlots.Side,
                              'Close-up': v.slots['Close-up'] || presetSlots['Close-up'],
                            },
                          }));
                          topTen.forEach((entry) => {
                            if (!existingMap.has(entry.displayName.toLowerCase())) {
                              const stockMap: Record<string, number> = {};
                              selectedSizes.forEach((sz) => {
                                stockMap[sz] = 0;
                              });
                              next.push({
                                id: `sc-${entry.id}-${Date.now()}-${next.length}`,
                                name: entry.displayName,
                                hex: entry.hex,
                                inStock: false,
                                slots: { ...presetSlots },
                                sizeStock: stockMap,
                              });
                            }
                          });
                          return next;
                        });
                        setProdFormError('');
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-[#0F766E] hover:bg-[#115E59] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-[#FFE500]" />
                      <span>1-क्लिक: 10 रंग × 4 फ़ोटो सेट बनाएं</span>
                    </button>

                    <div className="flex items-center gap-1.5 flex-wrap">
                      <input
                        type="color"
                        value={customColorHex}
                        onChange={(e) => setCustomColorHex(e.target.value)}
                        aria-label="कस्टम रंग चुनें"
                        className="w-8 h-8 rounded-lg border border-slate-300 cursor-pointer bg-white"
                      />
                      <input
                        type="text"
                        value={customColorName}
                        onChange={(e) => setCustomColorName(e.target.value)}
                        placeholder="कस्टम रंग नाम"
                        className="w-28 h-8 px-2 rounded-lg bg-white border border-slate-300 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const name = customColorName.trim();
                          if (!name) return;
                          const fallbackPhoto =
                            activeColorVariant?.slots?.Front ||
                            colorVariants.find((v) => v.slots.Front)?.slots.Front ||
                            '';
                          const stockMap: Record<string, number> = {};
                          selectedSizes.forEach((sz) => {
                            stockMap[sz] = 0;
                          });
                          setColorVariants((prev) => [
                            ...prev,
                            {
                              id: `sc-custom-${Date.now()}`,
                              name,
                              hex: customColorHex,
                              inStock: false,
                              slots: fallbackPhoto
                                ? {
                                    Front: fallbackPhoto,
                                    Back: fallbackPhoto,
                                    Side: fallbackPhoto,
                                    'Close-up': fallbackPhoto,
                                  }
                                : {},
                              sizeStock: stockMap,
                            },
                          ]);
                          setActiveVariantIdx(colorVariants.length);
                          setCustomColorName('');
                        }}
                        className="h-8 px-2.5 rounded-lg bg-slate-900 text-white text-[11px] font-extrabold cursor-pointer"
                      >
                        + रंग जोड़ें
                      </button>
                    </div>
                  </div>

                  {/* Active Color Variants Tabs */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-teal-200/70">
                    <span className="text-[11px] font-bold text-slate-600 mr-1">
                      चुने गए रंग:
                    </span>
                    {colorVariants.map((variant, idx) => {
                      const count = FOUR_PHOTO_SLOTS.filter(
                        (s) => Boolean(variant.slots[s.key])
                      ).length;
                      const isCurr = idx === safeActiveVariantIdx;
                      return (
                        <div
                          key={variant.id}
                          className={`inline-flex items-center rounded-xl border overflow-hidden ${
                            isCurr
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-800 border-slate-300'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => setActiveVariantIdx(idx)}
                            className="min-h-[34px] px-2.5 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <span
                              className="w-3 h-3 rounded-full border border-white/40 shrink-0"
                              style={getColorSwatchStyle(variant)}
                            />
                            <span>{variant.name}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                                isCurr
                                  ? 'bg-white/20 text-[#FFE500]'
                                  : 'bg-teal-50 text-teal-800'
                              }`}
                            >
                              {count}/4📸
                            </span>
                          </button>
                          {colorVariants.length > 1 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveColorVariant(idx)}
                              aria-label={`Remove ${variant.name}`}
                              className="px-2 min-h-[34px] hover:bg-red-500 hover:text-white cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* 4 Photo Slots (Front, Back, Side, Close-up) for Active Color */}
                  {activeColorVariant && (
                    <div className="p-3 rounded-xl bg-white border border-teal-200 space-y-2.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <p className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-black/25"
                              style={getColorSwatchStyle(activeColorVariant)}
                            />
                            <span>
                              &ldquo;{activeColorVariant.name}&rdquo; — {activeVariantFilledCount}/4 फ़ोटो तैयार
                            </span>
                          </p>
                          <p className="text-[10px] font-bold text-slate-500">
                            कुल ड्राफ्ट: {draftSummary.colorsWithPhotos}/{draftSummary.totalColors} रंग ·{' '}
                            {draftSummary.totalPhotos}/{draftSummary.maxPossiblePhotos} फ़ोटो{' '}
                            {draftSummary.isReadyToPublish ? '• पब्लिश के लिए तैयार' : '• कम से कम 1 फ़ोटो जोड़ें'}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={openAutoCameraForActiveVariant}
                            className="min-h-[38px] px-3.5 rounded-xl bg-[#D81B60] hover:bg-[#BE185D] text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer touch-manipulation"
                          >
                            <Camera className="w-3.5 h-3.5 text-[#FFE500]" />
                            <span>
                              {activeVariantNextSlot
                                ? `कैमरा से 4 फ़ोटो खींचें (${activeVariantNextMeta.stepNumber}/4: ${activeVariantNextMeta.shortLabel})`
                                : 'कैमरा से 4 फ़ोटो दोबारा खींचें'}
                            </span>
                          </button>
                          <label className="min-h-[38px] px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer">
                            {slotBusyKey === `${safeActiveVariantIdx}-batch` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ImagePlus className="w-3.5 h-3.5 text-[#FFE500]" />
                            )}
                            <span>🖼️ गैलरी बैच (4, 8, 12+ फ़ोटो)</span>
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              className="hidden"
                              onChange={(ev) =>
                                void handleBatchGalleryUpload(safeActiveVariantIdx, ev)
                              }
                            />
                          </label>
                        </div>
                      </div>

                      <input
                        ref={fallbackCameraInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(ev) => void handleFallbackQueueFileChange(ev)}
                      />

                      {/* Fallback: Bulk Paste Photo URLs (1 per line) */}
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor="seller-bulk-photo-urls"
                            className="text-[11px] font-extrabold text-slate-800"
                          >
                            Paste Photo URLs (1 per line)
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              assignBulkUrlsToVariant(
                                safeActiveVariantIdx,
                                sellerBulkUrlsInput
                              )
                            }
                            className="min-h-[30px] px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-extrabold cursor-pointer"
                          >
                            Add All URLs
                          </button>
                        </div>
                        <textarea
                          id="seller-bulk-photo-urls"
                          rows={2}
                          value={sellerBulkUrlsInput}
                          onChange={(e) => setSellerBulkUrlsInput(e.target.value)}
                          placeholder={`https://example.com/photo-1.jpg\nhttps://example.com/photo-2.jpg`}
                          className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-[11px] font-mono leading-snug resize-y"
                        />
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                        {FOUR_PHOTO_SLOTS.map((slot, slotIdx) => {
                          const photoUrl = activeColorVariant.slots[slot.key];
                          const isBusy =
                            slotBusyKey === `${safeActiveVariantIdx}-${slot.key}`;
                          const isNextInQueue =
                            activeVariantNextSlot === slot.key;
                          return (
                            <div
                              key={slot.key}
                              className={`rounded-xl border overflow-hidden flex flex-col transition-colors ${
                                isNextInQueue
                                  ? 'border-[#D81B60] bg-pink-50/40 ring-1 ring-[#D81B60]/30'
                                  : 'border-slate-200 bg-slate-50'
                              }`}
                            >
                              <div className="relative aspect-square bg-white flex items-center justify-center border-b border-slate-200">
                                {photoUrl ? (
                                  <>
                                    <img
                                      src={photoUrl}
                                      alt={`${activeColorVariant.name} ${slot.shortLabel}`}
                                      className="w-full h-full object-cover"
                                      loading="lazy"
                                      decoding="async"
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setColorVariants((prev) =>
                                          prev.map((v) =>
                                            v.id === activeColorVariant.id
                                              ? {
                                                  ...v,
                                                  slots: {
                                                    ...v.slots,
                                                    [slot.key]: undefined,
                                                  },
                                                }
                                              : v
                                          )
                                        )
                                      }
                                      aria-label={`Remove ${slot.shortLabel} photo`}
                                      className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-red-600 text-white flex items-center justify-center shadow cursor-pointer"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </>
                                ) : isBusy ? (
                                  <Loader2 className="w-6 h-6 animate-spin text-teal-700" />
                                ) : (
                                  <div className="text-center p-2 space-y-1">
                                    <span
                                      className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-black ${
                                        isNextInQueue
                                          ? 'bg-[#D81B60] text-white'
                                          : 'bg-slate-200 text-slate-600'
                                      }`}
                                    >
                                      {slotIdx + 1}
                                    </span>
                                    <p className="text-[10px] font-bold text-slate-500">
                                      {slot.hindiLabel}
                                    </p>
                                  </div>
                                )}
                              </div>
                              <div className="p-1.5 space-y-1">
                                <p className="text-[10px] font-extrabold text-slate-800 text-center truncate">
                                  {slotIdx + 1}. {slot.hindiLabel}
                                </p>
                                <div className="flex items-center gap-1">
                                  {photoUrl && slotIdx > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setColorVariants((prev) =>
                                          swapVariantPhotoSlots(
                                            prev,
                                            activeColorVariant.id,
                                            slot.key,
                                            FOUR_PHOTO_SLOTS[slotIdx - 1].key
                                          )
                                        )
                                      }
                                      aria-label="बाएँ खिसकाएँ"
                                      className="w-7 min-h-[30px] rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-900 text-xs font-black flex items-center justify-center cursor-pointer shrink-0"
                                    >
                                      ←
                                    </button>
                                  )}
                                  <label className="flex-1 min-h-[30px] px-1.5 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-900 text-[10px] font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer">
                                    <ImagePlus className="w-3 h-3 shrink-0" />
                                    <span>{photoUrl ? 'बदलें' : 'गैलरी'}</span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      multiple
                                      className="hidden"
                                      onChange={(ev) =>
                                        void handleSlotFileUpload(
                                          safeActiveVariantIdx,
                                          slot.key,
                                          ev
                                        )
                                      }
                                    />
                                  </label>
                                  {photoUrl &&
                                    slotIdx < FOUR_PHOTO_SLOTS.length - 1 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setColorVariants((prev) =>
                                            swapVariantPhotoSlots(
                                              prev,
                                              activeColorVariant.id,
                                              slot.key,
                                              FOUR_PHOTO_SLOTS[slotIdx + 1].key
                                            )
                                          )
                                        }
                                        aria-label="दाएँ खिसकाएँ"
                                        className="w-7 min-h-[30px] rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-900 text-xs font-black flex items-center justify-center cursor-pointer shrink-0"
                                      >
                                        →
                                      </button>
                                    )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* First-Class Video Parts Section (15–20 min sequential parts, URL-only storage) */}
                  <SellerVideoPartsSection
                    productVideoParts={productVideoParts}
                    onChangeProductVideoParts={setProductVideoParts}
                    activeColor={
                      activeColorVariant
                        ? {
                            id: activeColorVariant.id,
                            name: activeColorVariant.name,
                            videoParts: activeColorVariant.videoParts,
                          }
                        : undefined
                    }
                    onChangeColorVideoParts={(colorId, nextParts) =>
                      setColorVariants((prev) =>
                        prev.map((v) =>
                          v.id === colorId ? { ...v, videoParts: nextParts } : v
                        )
                      )
                    }
                    onNotify={showToast}
                  />
                </div>

                {/* STEP 2: PRODUCT TITLE, CATEGORY, MRP, PRICE, DESCRIPTION WITH VOICE-TO-TEXT */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="sm:col-span-2">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-[11px] font-extrabold text-slate-700">
                        प्रोडक्ट का नाम (Product Name) *
                      </label>
                      <div className="flex items-center gap-1">
                        <HindiVoiceMicButton
                          compact
                          promptSpeech="अपने प्रोडक्ट का नाम बोलें।"
                          onTranscript={(t) => setProdTitle(t.trim())}
                        />
                        <FieldVoiceButton
                          fieldKey="seller-prod-title"
                          text="यहाँ प्रोडक्ट का पूरा और साफ़ नाम लिखें, जैसे कॉटन कैज़ुअल शर्ट नेवी ब्लू।"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      required
                      value={prodTitle}
                      onFocus={() =>
                        speakField(
                          'seller-prod-title',
                          'यहाँ अपने प्रोडक्ट का पूरा नाम लिखें या माइक से बोलें।'
                        )
                      }
                      onChange={(e) => setProdTitle(e.target.value)}
                      placeholder="उदा. Men Cotton Casual Shirt — Navy Blue"
                      className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-semibold focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-[11px] font-extrabold text-slate-700">
                        कैटेगरी (Category) *
                      </label>
                      <FieldVoiceButton
                        fieldKey="seller-prod-category"
                        text="लिस्ट में से अपने प्रोडक्ट की सही कैटेगरी चुनें।"
                      />
                    </div>
                    <select
                      value={prodCategory}
                      onFocus={() =>
                        speakField(
                          'seller-prod-category',
                          'यहाँ से अपने सामान की सही कैटेगरी चुनें।'
                        )
                      }
                      onChange={(e) => setProdCategory(e.target.value)}
                      className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                    >
                      {availableCategories
                        .filter((cat) => cat.id !== 'All')
                        .map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.label}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="block text-[11px] font-extrabold text-slate-700">
                          MRP ₹ *
                        </label>
                        <HindiVoiceMicButton
                          compact
                          promptSpeech="एम आर पी कीमत बोलें।"
                          onTranscript={(t) => {
                            const n = t.replace(/\D/g, '');
                            if (n) setProdMrp(n);
                          }}
                        />
                      </div>
                      <input
                        type="number"
                        min={1}
                        required
                        value={prodMrp}
                        onFocus={() =>
                          speakField(
                            'seller-prod-mrp',
                            'यहाँ सामान की असली एम आर पी कीमत रुपये में लिखें।'
                          )
                        }
                        onChange={(e) => setProdMrp(e.target.value)}
                        placeholder="उदा. 799"
                        className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                      />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <label className="block text-[11px] font-extrabold text-slate-700">
                          बेचने की कीमत ₹ *
                        </label>
                        <HindiVoiceMicButton
                          compact
                          promptSpeech="बेचने की कीमत रुपये में बोलें।"
                          onTranscript={(t) => {
                            const n = t.replace(/\D/g, '');
                            if (n) setProdPrice(n);
                          }}
                        />
                      </div>
                      <input
                        type="number"
                        min={1}
                        required
                        value={prodPrice}
                        onFocus={() =>
                          speakField(
                            'seller-prod-price',
                            'ग्राहक के लिए बेचने की कीमत रुपये में लिखें।'
                          )
                        }
                        onChange={(e) => setProdPrice(e.target.value)}
                        placeholder="उदा. 499"
                        className="w-full h-11 px-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-bold focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                      />
                    </div>
                  </div>
                </div>

                {/* Live Seller Rate & Payout Calculator (ऑटो-हिसाब) */}
                {(() => {
                  const commResolved = resolveCommissionPercent(storeSettings, {
                    sellerId: activeSeller.id,
                    category: prodCategory,
                    fallbackPercent: activeSeller.commissionPercent,
                  });
                  const calc = calculateSellerRateBreakdown({
                    grossRate: Number(prodPrice) || 0,
                    freeDeliveryThreshold:
                      storeSettings.freeDeliveryThreshold || 499,
                    deliveryFee: storeSettings.deliveryFee ?? 40,
                    commissionPercent: commResolved.percent,
                    reverseShippingFee:
                      storeSettings.commissionConfig?.reverseShippingFee ?? 40,
                  });
                  return (
                    <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div>
                        <p className="text-[10px] font-bold text-slate-600">
                          कुल दर (Gross Rate)
                        </p>
                        <p className="font-extrabold text-slate-900 tabular-nums">
                          {formatINR(calc.grossRate)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-slate-600">
                          डिलीवरी / हैंडलिंग (≥₹
                          {storeSettings.freeDeliveryThreshold || 499} फ्री)
                        </p>
                        <p className="font-extrabold text-slate-900 tabular-nums">
                          {calc.freeDeliveryApplied
                            ? '₹0 (फ्री)'
                            : formatINR(calc.deliveryCharge)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold text-amber-800">
                          कमीशन ({calc.commissionPercent}% ·{' '}
                          {commResolved.source === 'seller'
                            ? 'सेलर दर'
                            : commResolved.source === 'category'
                              ? 'कैटेगरी दर'
                              : 'ग्लोबल दर'}
                          )
                        </p>
                        <p className="font-extrabold text-amber-900 tabular-nums">
                          -{formatINR(calc.commissionDeduction)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-extrabold text-emerald-800">
                          अनुमानित शुद्ध पेआउट (ऑटो-हिसाब)
                        </p>
                        <p className="font-black text-emerald-800 text-sm tabular-nums">
                          {formatINR(calc.estimatedNetPayout)}
                        </p>
                      </div>
                    </div>
                  );
                })()}

                {/* STEP 3: COMPLETE KIDS & ADULTS SIZE CHARTS + PER-COLOR/SIZE 1-TAP STOCK */}
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-teal-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-extrabold text-teal-950 flex items-center gap-1.5">
                      <Ruler className="w-4 h-4 text-teal-700" />
                      <span>
                        2. 📏 Kids व Adults का पूरा साइज़ चार्ट चुनें व स्टॉक सेट करें
                      </span>
                    </p>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setShowChartPreview((v) => !v)}
                        className="min-h-[28px] px-2.5 rounded-lg bg-white border border-teal-300 text-[10px] font-extrabold text-teal-900 cursor-pointer"
                      >
                        {showChartPreview ? 'माप चार्ट छुपाएं' : '📏 माप चार्ट देखें'}
                      </button>
                      <FieldVoiceButton
                        fieldKey="seller-size-chart-help"
                        text="बच्चों के कपड़े, बड़ों के कपड़े, पैंट या जूते चप्पल में से सही चार्ट चुनें और जिस साइज़ का माल हो उस पर टैप करके स्टॉक चालू या बंद करें।"
                      />
                    </div>
                  </div>

                  {/* 6 Complete Size Chart Category Buttons */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {(Object.keys(COMPLETE_SIZE_CHARTS) as CompleteSizeChartKey[]).map(
                      (key) => {
                        const def = COMPLETE_SIZE_CHARTS[key];
                        const active = sizeChartKey === key;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => handleSelectSizeChart(key)}
                            className={`p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-teal-800 text-white border-teal-900 shadow-xs'
                                : 'bg-white text-slate-800 border-slate-200 hover:border-teal-400'
                            }`}
                          >
                            <p className="text-xs font-extrabold">{def.labelHi}</p>
                            <p
                              className={`text-[10px] mt-0.5 ${
                                active ? 'text-teal-100' : 'text-slate-500'
                              }`}
                            >
                              {def.shortHint}
                            </p>
                          </button>
                        );
                      }
                    )}
                  </div>

                  {/* Size Chart Measurement Preview Table */}
                  {showChartPreview && (
                    <div className="rounded-xl border border-teal-200 bg-white overflow-x-auto max-h-52">
                      <table className="w-full text-[11px] text-left">
                        <thead className="bg-teal-50 text-teal-950 font-extrabold sticky top-0">
                          <tr>
                            <th className="px-2.5 py-1.5">Size</th>
                            {COMPLETE_SIZE_CHARTS[sizeChartKey].isFootwear ? (
                              <>
                                <th className="px-2.5 py-1.5">Foot Length (cm)</th>
                                <th className="px-2.5 py-1.5">Foot Length (in)</th>
                              </>
                            ) : (
                              <>
                                <th className="px-2.5 py-1.5">Chest (in)</th>
                                <th className="px-2.5 py-1.5">Length (in)</th>
                                <th className="px-2.5 py-1.5">Waist (in)</th>
                              </>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {COMPLETE_SIZE_CHARTS[sizeChartKey].rows.map((r) => (
                            <tr key={r.size}>
                              <td className="px-2.5 py-1 font-extrabold text-slate-900">
                                {r.size}
                              </td>
                              {COMPLETE_SIZE_CHARTS[sizeChartKey].isFootwear ? (
                                <>
                                  <td className="px-2.5 py-1">{r.footLengthCm}</td>
                                  <td className="px-2.5 py-1">{r.footLengthIn}</td>
                                </>
                              ) : (
                                <>
                                  <td className="px-2.5 py-1">{r.chestIn}</td>
                                  <td className="px-2.5 py-1">{r.lengthIn}</td>
                                  <td className="px-2.5 py-1">{r.waistIn}</td>
                                </>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Selectable Size Pills + Custom Size */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {COMPLETE_SIZE_CHARTS[sizeChartKey].sizes.map((sz) => {
                      const chosen = selectedSizes.includes(sz);
                      return (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => handleToggleSizeChip(sz)}
                          className={`min-h-[30px] px-2.5 rounded-lg text-[11px] font-extrabold border cursor-pointer ${
                            chosen
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-300'
                          }`}
                        >
                          {chosen ? `✓ ${sz}` : `+ ${sz}`}
                        </button>
                      );
                    })}
                    {selectedSizes
                      .filter(
                        (sz) => !COMPLETE_SIZE_CHARTS[sizeChartKey].sizes.includes(sz)
                      )
                      .map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => handleToggleSizeChip(sz)}
                          className="min-h-[30px] px-2.5 rounded-lg text-[11px] font-extrabold bg-slate-900 text-white border border-slate-900 cursor-pointer"
                        >
                          ✓ {sz}
                        </button>
                      ))}
                    <div className="inline-flex items-center gap-1">
                      <input
                        type="text"
                        value={customSizeInput}
                        onChange={(e) => setCustomSizeInput(e.target.value)}
                        placeholder="कस्टम साइज़ (1kg)"
                        className="w-28 h-8 px-2 rounded-lg bg-white border border-slate-300 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const c = customSizeInput.trim();
                          if (c && !selectedSizes.includes(c)) {
                            setSelectedSizes((p) => [...p, c]);
                            setCustomSizeInput('');
                          }
                        }}
                        className="h-8 px-2.5 rounded-lg bg-teal-700 text-white text-xs font-extrabold cursor-pointer"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {/* Per-Color & Per-Size 1-Tap Stock Toggle Matrix + Voice Stock Control */}
                  {activeColorVariant && (
                    <div className="p-3 rounded-xl bg-white border border-teal-200 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                          <span
                            className="w-3.5 h-3.5 rounded-full border border-black/25"
                            style={getColorSwatchStyle(activeColorVariant)}
                          />
                          <span>
                            &ldquo;{activeColorVariant.name}&rdquo; का साइज़-वाइज़ स्टॉक (1-टैप या बोलकर बदलें):
                          </span>
                        </p>
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <input
                            type="number"
                            min={0}
                            max={999}
                            value={bulkStockInput}
                            onChange={(e) => setBulkStockInput(e.target.value)}
                            placeholder="बल्क स्टॉक"
                            className="w-20 h-8 px-2 rounded-lg bg-slate-50 border border-slate-300 text-xs font-bold text-center"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const qty = Math.max(
                                0,
                                Math.min(999, Math.round(Number(bulkStockInput) || 0))
                              );
                              setColorVariants((prev) =>
                                prev.map((v, i) => {
                                  if (i !== safeActiveVariantIdx) return v;
                                  const nextStock: Record<string, number> = {
                                    ...v.sizeStock,
                                  };
                                  selectedSizes.forEach((sz) => {
                                    nextStock[sz] = qty;
                                  });
                                  return {
                                    ...v,
                                    sizeStock: nextStock,
                                    inStock: qty > 0,
                                  };
                                })
                              );
                            }}
                            className="h-8 px-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-extrabold cursor-pointer"
                          >
                            सभी में भरें
                          </button>
                          <HindiVoiceMicButton
                            compact
                            label="बोलकर स्टॉक बदलें"
                            promptSpeech="बोलें जैसे काला XL आउट ऑफ स्टॉक करो, या लाल M स्टॉक 5 करो।"
                            onTranscript={(t, isFinal) => {
                              if (isFinal) handleVoiceStockInAddForm(t);
                            }}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {selectedSizes.map((sz) => {
                          const qty = activeColorVariant.sizeStock[sz] ?? 0;
                          const isOut = qty <= 0;
                          return (
                            <div
                              key={sz}
                              className={`p-2 rounded-xl border text-xs flex items-center justify-between gap-1.5 ${
                                isOut
                                  ? 'bg-red-50 border-red-200'
                                  : 'bg-emerald-50/70 border-emerald-200'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  handleSetVariantSizeStock(
                                    safeActiveVariantIdx,
                                    sz,
                                    isOut ? 1 : 0
                                  )
                                }
                                className="text-left min-w-0 cursor-pointer"
                              >
                                <span className="block font-extrabold text-slate-900 truncate">
                                  {sz}
                                </span>
                                <span
                                  className={`text-[10px] font-extrabold ${
                                    isOut ? 'text-red-700' : 'text-emerald-800'
                                  }`}
                                >
                                  {isOut ? 'Out' : 'In Stock'}
                                </span>
                              </button>
                              <input
                                type="number"
                                min={0}
                                max={999}
                                value={qty}
                                onChange={(e) =>
                                  handleSetVariantSizeStock(
                                    safeActiveVariantIdx,
                                    sz,
                                    Number(e.target.value)
                                  )
                                }
                                aria-label={`Stock for ${activeColorVariant.name} ${sz}`}
                                className="w-12 h-8 px-1.5 rounded-lg bg-white border border-slate-300 text-xs font-black text-center tabular-nums"
                              />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Short Description */}
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-[11px] font-extrabold text-slate-700">
                      विवरण (Short Description — ऑटो-सिस्टम अपने आप भी भरता है)
                    </label>
                    <div className="flex items-center gap-1">
                      <HindiVoiceMicButton
                        compact
                        promptSpeech="सामान के कपड़े और क्वालिटी के बारे में बोलें।"
                        onTranscript={(t) => setProdDesc(t.trim())}
                      />
                      <FieldVoiceButton
                        fieldKey="seller-prod-desc"
                        text="सामान के कपड़े, क्वालिटी या पैक के बारे में थोड़ी जानकारी लिखें। यह वैकल्पिक है।"
                      />
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    value={prodDesc}
                    onFocus={() =>
                      speakField(
                        'seller-prod-desc',
                        'प्रोडक्ट के बारे में थोड़ी जानकारी लिखें या बोलें।'
                      )
                    }
                    onChange={(e) => setProdDesc(e.target.value)}
                    placeholder="कपड़ा, क्वालिटी या पैक की जानकारी लिखें..."
                    className="w-full p-3 rounded-xl bg-slate-50 border border-slate-300 text-sm font-medium focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="submit"
                    className="min-h-[46px] px-6 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-sm font-extrabold inline-flex items-center gap-2 shadow-sm cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>मंज़ूरी के लिए सबमिट करें (Submit for Approval)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddForm(false)}
                    className="min-h-[46px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    रद्द करें
                  </button>
                </div>
              </form>
            )}

            {/* Seller Product List */}
            {myProducts.length === 0 ? (
              <div className="p-8 rounded-2xl bg-white border border-dashed border-teal-300 text-center space-y-2">
                <Package className="w-10 h-10 text-teal-600 mx-auto" />
                <p className="font-display font-extrabold text-base text-slate-900">
                  अभी आपकी दुकान का कोई प्रोडक्ट अपलोड नहीं है
                </p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  ऊपर &quot;+ नया प्रोडक्ट जोड़ें&quot; बटन दबाकर अपनी दुकान का पहला सामान
                  अपलोड करें। ओनर के अप्रूव करते ही यह ZivkoShop पर दिखने लगेगा।
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {myProducts.map((product) => {
                  const thumb =
                    product.image ||
                    product.images?.[0] ||
                    product.colors?.[0]?.image;
                  const status = product.sellerApprovalStatus || 'approved';
                  const stockQty = getProductTotalStock(product);
                  const isEditing = editingProdId === product.id;

                  return (
                    <div
                      key={product.id}
                      className="rounded-2xl bg-white border border-slate-200 p-3.5 space-y-3 shadow-2xs"
                    >
                      <div className="flex gap-3">
                        <div className="w-20 h-20 rounded-xl bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={product.title}
                              className="w-full h-full object-cover"
                              loading="lazy"
                              decoding="async"
                            />
                          ) : (
                            <Package className="w-7 h-7 text-slate-400" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {status === 'pending' && (
                              <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-extrabold inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                ⏳ मंज़ूरी बाकी / Pending
                              </span>
                            )}
                            {status === 'approved' && (
                              <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-300 text-[10px] font-extrabold inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" />
                                ✅ लाइव / Live
                              </span>
                            )}
                            {status === 'rejected' && (
                              <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-900 border border-red-300 text-[10px] font-extrabold inline-flex items-center gap-1">
                                <XCircle className="w-3 h-3" />
                                ❌ अस्वीकृत / Rejected
                              </span>
                            )}
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                product.inStock
                                  ? 'bg-teal-50 text-teal-800 border border-teal-200'
                                  : 'bg-slate-200 text-slate-700'
                              }`}
                            >
                              {product.inStock
                                ? `In Stock (${stockQty})`
                                : 'Out of Stock'}
                            </span>
                            {(() => {
                              const photoCount = Math.max(
                                product.images?.length || 0,
                                (product.colors || []).reduce(
                                  (sum, c) => sum + (c.photos?.length || 0),
                                  0
                                ),
                                product.image ? 1 : 0
                              );
                              const videoCount =
                                getTotalProductVideoParts(product).length;
                              return (
                                <>
                                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 text-[10px] font-extrabold">
                                    📷 {photoCount} फ़ोटो
                                  </span>
                                  {videoCount > 0 && (
                                    <span className="px-2 py-0.5 rounded-full bg-pink-50 text-[#D81B60] border border-pink-200 text-[10px] font-extrabold inline-flex items-center gap-1">
                                      <Video className="w-3 h-3" />
                                      {videoCount} वीडियो भाग
                                    </span>
                                  )}
                                </>
                              );
                            })()}
                          </div>
                          <h4 className="font-display font-extrabold text-sm text-slate-900 line-clamp-2">
                            {product.title}
                          </h4>
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-black text-teal-800">
                              {formatINR(product.price)}
                            </span>
                            {product.mrp > product.price && (
                              <span className="line-through text-slate-400">
                                {formatINR(product.mrp)}
                              </span>
                            )}
                            <span className="text-slate-500">
                              · {product.primaryCategory}
                            </span>
                          </div>
                          {product.sellerRejectionReason && (
                            <p className="text-[11px] font-bold text-red-700 bg-red-50 px-2 py-1 rounded-lg">
                              कारण: {product.sellerRejectionReason}
                            </p>
                          )}
                        </div>
                      </div>

                      {isEditing ? (
                        <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-200 space-y-2">
                          <div>
                            <div className="flex items-center justify-between gap-2 mb-0.5">
                              <label className="text-[10px] font-bold text-slate-600">
                                प्रोडक्ट का नाम (बदलने पर फिर से Owner Approval लगेगा)
                              </label>
                              <FieldVoiceButton
                                fieldKey={`seller-edit-title-${product.id}`}
                                text="प्रोडक्ट का नया नाम लिखें। नाम या कीमत बदलने पर ओनर की मंज़ूरी दोबारा लगेगी।"
                              />
                            </div>
                            <input
                              type="text"
                              value={editTitleVal}
                              onFocus={() =>
                                speakField(
                                  `seller-edit-title-${product.id}`,
                                  'प्रोडक्ट का नया नाम लिखें।'
                                )
                              }
                              onChange={(e) => setEditTitleVal(e.target.value)}
                              className="w-full h-9 px-2.5 rounded-lg bg-white border border-teal-300 text-xs font-bold"
                            />
                          </div>
                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="text-[10px] font-bold text-slate-600">
                                Selling ₹ *
                              </label>
                              <input
                                type="number"
                                min={1}
                                value={editPriceVal}
                                onFocus={() =>
                                  speakField(
                                    `seller-edit-price-${product.id}`,
                                    'नई सेलिंग कीमत रुपये में लिखें।'
                                  )
                                }
                                onChange={(e) => setEditPriceVal(e.target.value)}
                                className="w-full h-9 px-2 rounded-lg bg-white border border-teal-300 text-xs font-bold"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-bold text-slate-600">
                                MRP ₹
                              </label>
                              <input
                                type="number"
                                min={1}
                                value={editMrpVal}
                                onFocus={() =>
                                  speakField(
                                    `seller-edit-mrp-${product.id}`,
                                    'नई एम आर पी कीमत लिखें।'
                                  )
                                }
                                onChange={(e) => setEditMrpVal(e.target.value)}
                                className="w-full h-9 px-2 rounded-lg bg-white border border-teal-300 text-xs font-bold"
                              />
                            </div>
                            <div>
                              <label className="text-[10px] font-bold text-slate-600">
                                Stock Qty
                              </label>
                              <input
                                type="number"
                                min={0}
                                value={editStockVal}
                                onFocus={() =>
                                  speakField(
                                    `seller-edit-stock-${product.id}`,
                                    'नया स्टॉक मात्रा लिखें। सिर्फ स्टॉक बदलने पर सामान तुरंत लाइव रहेगा।'
                                  )
                                }
                                onChange={(e) => setEditStockVal(e.target.value)}
                                className="w-full h-9 px-2 rounded-lg bg-white border border-teal-300 text-xs font-bold"
                              />
                            </div>
                          </div>
                          {/* Flexible Edit Product Photos (Gallery/3D/Edited/Downloaded or Camera) */}
                          <div className="p-2 rounded-xl bg-white border border-teal-200 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <span className="text-[11px] font-extrabold text-teal-950">
                                🖼️ प्रोडक्ट फ़ोटो बदलें / जोड़ें ({editPhotos.length}):
                              </span>
                              <div className="flex items-center gap-1.5">
                                <label className="h-7 px-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer">
                                  {editPhotosBusy ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <ImagePlus className="w-3 h-3" />
                                  )}
                                  <span>गैलरी / 3D / फ़ाइलें</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    className="hidden"
                                    onChange={(ev) => void handleEditProductPhotosUpload(ev)}
                                  />
                                </label>
                                <label className="h-7 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer">
                                  <Camera className="w-3 h-3" />
                                  <span>कैमरा</span>
                                  <input
                                    type="file"
                                    accept="image/*"
                                    multiple
                                    className="hidden"
                                    onChange={(ev) => void handleEditProductPhotosUpload(ev)}
                                  />
                                </label>
                              </div>
                            </div>
                            <div className="space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-bold text-slate-700">
                                  Paste Photo URLs (1 per line)
                                </span>
                                <button
                                  type="button"
                                  onClick={handleAddEditBulkPhotoUrls}
                                  className="h-6 px-2 rounded bg-teal-900 text-white text-[10px] font-bold cursor-pointer"
                                >
                                  + Add URLs
                                </button>
                              </div>
                              <textarea
                                rows={2}
                                value={sellerEditBulkUrlsInput}
                                onChange={(e) =>
                                  setSellerEditBulkUrlsInput(e.target.value)
                                }
                                placeholder={`https://example.com/photo-1.jpg\nhttps://example.com/photo-2.jpg`}
                                className="w-full px-2 py-1 rounded-lg bg-slate-50 border border-slate-300 text-[10px] font-mono resize-y"
                              />
                            </div>
                            {editPhotos.length > 0 && (
                              <div className="grid grid-cols-4 gap-1.5">
                                {editPhotos.map((url, pIdx) => (
                                  <div
                                    key={`${url.slice(0, 24)}-${pIdx}`}
                                    className="relative aspect-square rounded-lg overflow-hidden border border-slate-200 bg-slate-50"
                                  >
                                    <img
                                      src={url}
                                      alt={`Edit ${pIdx + 1}`}
                                      className="w-full h-full object-cover"
                                      loading="lazy"
                                      decoding="async"
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setEditPhotos((prev) =>
                                          prev.filter((_, i) => i !== pIdx)
                                        )
                                      }
                                      aria-label="Remove photo"
                                      className="absolute top-1 right-1 w-5 h-5 rounded-full bg-red-600 text-white flex items-center justify-center shadow cursor-pointer"
                                    >
                                      <Trash2 className="w-2.5 h-2.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>

                          <p className="text-[10px] text-amber-800 font-semibold">
                            ℹ️ नाम या कीमत बदलने पर प्रोडक्ट ओनर की मंज़ूरी के लिए जाएगा। फ़ोटो व स्टॉक तुरंत अपडेट होते हैं।
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleSaveQuickEdit(product)}
                              className="h-9 px-3.5 rounded-lg bg-teal-700 text-white text-xs font-extrabold cursor-pointer"
                            >
                              सेव करें
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingProdId(null)}
                              className="h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                            >
                              रद्द
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingProdId(product.id);
                                setEditTitleVal(product.title);
                                setEditPriceVal(String(product.price));
                                setEditMrpVal(String(product.mrp));
                                setEditStockVal(String(stockQty));
                                const initialPhotos = Array.from(
                                  new Set(
                                    [
                                      product.image,
                                      ...(product.images || []),
                                      ...(product.colors?.[0]?.photos?.map((p) => p.url) || []),
                                    ].filter((u): u is string => Boolean(u))
                                  )
                                ).filter(Boolean);
                                setEditPhotos(initialPhotos);
                              }}
                              className="min-h-[36px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>नाम / कीमत / स्टॉक / फ़ोटो बदलें</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setVariantMatrixProdId((cur) =>
                                  cur === product.id ? null : product.id
                                )
                              }
                              className="min-h-[36px] px-3 rounded-xl bg-teal-50 hover:bg-teal-100 border border-teal-200 text-teal-900 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Palette className="w-3.5 h-3.5" />
                              <span>रंग/साइज़ स्टॉक</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleProductStock(product)}
                              className={`min-h-[36px] px-3 rounded-xl text-xs font-extrabold cursor-pointer ${
                                product.inStock
                                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                            >
                              {product.inStock
                                ? 'Out of Stock करें'
                                : 'In Stock चालू करें'}
                            </button>
                          </div>

                          {/* Per-Color & Per-Size 1-Tap Stock & Hindi Voice Drawer */}
                          {variantMatrixProdId === product.id && (
                            <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="text-[11px] font-extrabold text-teal-950">
                                  हर रंग व साइज़ का स्टॉक 1-टैप या बोलकर बदलें:
                                </span>
                                <HindiVoiceMicButton
                                  compact
                                  label="बोलकर स्टॉक बदलें"
                                  promptSpeech="बोलें जैसे काला L आउट ऑफ स्टॉक करो, या सभी इन स्टॉक करो।"
                                  onTranscript={(t, isFinal) => {
                                    if (isFinal) {
                                      handleVoiceStockOnProductCard(product, t);
                                    }
                                  }}
                                />
                              </div>
                              {(product.colors || []).map((col, colIdx) => {
                                const szList =
                                  product.sizes?.length > 0
                                    ? product.sizes
                                    : ['Free Size'];
                                return (
                                  <div
                                    key={col.id || col.name || colIdx}
                                    className="p-2 rounded-lg bg-white border border-teal-100 space-y-1.5"
                                  >
                                    <div className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                                      <span
                                        className="w-3 h-3 rounded-full border border-black/25"
                                        style={getColorSwatchStyle(col)}
                                      />
                                      <span>{col.name}</span>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {szList.map((sz) => {
                                        const curQty =
                                          col.sizeStock?.[sz] ??
                                          (product.inStock && col.inStock !== false
                                            ? 5
                                            : 0);
                                        const isOut = curQty <= 0;
                                        return (
                                          <button
                                            key={sz}
                                            type="button"
                                            onClick={() => {
                                              const nextQty = isOut ? 10 : 0;
                                              const nextColors = (
                                                product.colors || []
                                              ).map((c, cIdx) => {
                                                if (cIdx !== colIdx) return c;
                                                const nextMap = {
                                                  ...(c.sizeStock || {}),
                                                  [sz]: nextQty,
                                                };
                                                const hasAny = szList.some(
                                                  (s) => (nextMap[s] ?? 0) > 0
                                                );
                                                return {
                                                  ...c,
                                                  sizeStock: nextMap,
                                                  inStock: hasAny,
                                                };
                                              });
                                              onUpdateProduct(product.id, {
                                                inStock: nextColors.some(
                                                  (c) => c.inStock !== false
                                                ),
                                                colors: nextColors,
                                              });
                                              showToast(
                                                `${col.name} (${sz}) → ${nextQty > 0 ? 'In Stock (10)' : 'Out of Stock'}`
                                              );
                                            }}
                                            className={`min-h-[28px] px-2 rounded-lg text-[11px] font-extrabold border cursor-pointer ${
                                              isOut
                                                ? 'bg-red-50 text-red-700 border-red-200 line-through'
                                                : 'bg-emerald-50 text-emerald-900 border-emerald-300'
                                            }`}
                                          >
                                            {sz}: {isOut ? 'Out' : curQty}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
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

        {/* TAB 2: MY ORDERS & PICKUP READY */}
        {activeTab === 'orders' && (
          <div className="space-y-3.5">
            <h2 className="font-display font-extrabold text-base sm:text-lg text-slate-900">
              🛍️ मेरी दुकान के ऑर्डर ({myOrders.length})
            </h2>

            {myOrders.length === 0 ? (
              <div className="p-8 rounded-2xl bg-white border border-dashed border-teal-300 text-center space-y-2">
                <ShoppingBag className="w-10 h-10 text-teal-600 mx-auto" />
                <p className="font-display font-extrabold text-base text-slate-900">
                  अभी आपकी दुकान के लिए कोई ऑर्डर नहीं आया है
                </p>
                <p className="text-xs text-slate-500">
                  जैसे ही कोई ग्राहक आपका प्रोडक्ट ऑर्डर करेगा, वह तुरंत यहाँ दिखेगा और आप
                  &quot;पैक तैयार है (Ready for Pickup)&quot; मार्क कर सकेंगे।
                </p>
              </div>
            ) : (
              myOrders.map(({ order, myItems, mySubtotal }) => {
                const pickupState = order.sellerPickupReady?.[activeSeller.id];
                const isReady = Boolean(pickupState?.ready);
                const isClosed =
                  order.status === 'Delivered' || order.status === 'Cancelled';
                const isBusy = busyOrderId === order.orderId;

                return (
                  <article
                    key={order.orderId}
                    className="rounded-2xl bg-white border-2 border-slate-200 p-4 space-y-3 shadow-2xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display font-extrabold text-base text-slate-900">
                            {order.orderId}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-800 text-[11px] font-extrabold">
                            {order.status}
                          </span>
                          {(order.assignedDeliveryBoyName ||
                            order.assignedRiderName) && (
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                                order.deliveryStatus === 'Transfer Requested'
                                  ? 'bg-amber-100 border-amber-300 text-amber-950'
                                  : order.deliveryStatus === 'Confirmed'
                                    ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                                    : order.deliveryStatus === 'Delivered'
                                      ? 'bg-emerald-600 border-emerald-700 text-white'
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
                        </div>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          🕒 {order.createdAt} · ग्राहक: {order.customerName} ({order.pincode})
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-1">
                          <span className="text-xs font-mono font-bold text-slate-700 tabular-nums">
                            {maskIndianMobile(order.customerMobile)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                            🔒 नंबर सुरक्षित
                          </span>
                        </div>
                      </div>
                      <div className="text-right">
                        <p className="text-[11px] text-slate-500 font-bold">
                          आपकी दुकान का बिल
                        </p>
                        <p className="font-display font-black text-base text-teal-800 tabular-nums">
                          {formatINR(mySubtotal)}
                        </p>
                      </div>
                    </div>

                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
                      {myItems.map((it) => (
                        <div
                          key={it.id}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-bold text-slate-800">
                            • {it.quantity}× {it.title}
                            {it.selectedSize ? ` (${it.selectedSize})` : ''}
                            {it.selectedColor ? ` · ${it.selectedColor}` : ''}
                          </span>
                          <span className="font-extrabold text-slate-900 tabular-nums shrink-0">
                            {formatINR(it.lineTotal)}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPackingSlipTarget({ order, myItems, mySubtotal })
                        }
                        className="min-h-[44px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer touch-manipulation"
                      >
                        <FileText className="w-4 h-4 shrink-0 text-[#FFE500]" />
                        <span>🧾 पैकिंग स्लिप (Packing Slip)</span>
                      </button>

                      {!isClosed && (
                        <button
                          type="button"
                          onClick={() => setActiveCallOrder(order)}
                          className="min-h-[44px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer touch-manipulation"
                        >
                          <PhoneCall className="w-4 h-4 shrink-0" />
                          <span>📞 ग्राहक को कॉल करें (Call Customer)</span>
                        </button>
                      )}
                      {order.status === 'Delivered' &&
                        !order.returnRequest &&
                        onRequestLiveInspection && (
                          <button
                            type="button"
                            onClick={() => {
                              onRequestLiveInspection(
                                order.orderId,
                                activeSeller.shopName,
                                'दुकानदार ने लाइव कैमरा व टॉर्च से एक्सचेंज जाँच माँगी है'
                              );
                              showToast(
                                `📹 ऑर्डर ${order.orderId} के ग्राहक को लाइव जाँच लिंक भेज दिया गया है!`
                              );
                            }}
                            className={`min-h-[44px] px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer touch-manipulation ${
                              order.liveInspectionInvite?.status === 'pending'
                                ? 'bg-indigo-100 border border-indigo-300 text-indigo-900'
                                : 'bg-indigo-600 hover:bg-indigo-700 text-white'
                            }`}
                          >
                            <Video className="w-4 h-4 shrink-0" />
                            <span>
                              {order.liveInspectionInvite?.status === 'pending'
                                ? '📹 लाइव जाँच अनुरोध भेजा गया'
                                : '📹 लाइव एक्सचेंज जाँच भेजें'}
                            </span>
                          </button>
                        )}
                    </div>

                    {isReady ? (
                      <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-extrabold flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5">
                          <Check className="w-4 h-4 text-emerald-700" />
                          <span>
                            📦 पैक तैयार है (Ready for Pickup) — डिलीवरी बॉय को सूचना भेज
                            दी गई है
                          </span>
                        </span>
                        <span className="text-[10px] text-emerald-700 shrink-0">
                          {pickupState?.readyAt}
                        </span>
                      </div>
                    ) : !isClosed ? (
                      <div className="space-y-2">
                        {!pickupState?.accepted && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleAcceptOrder(order)}
                            className="w-full min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-slate-950 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-2xs cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>✅ ऑर्डर स्वीकार करें (Accept Order)</span>
                          </button>
                        )}
                        {pickupState?.accepted && (
                          <p className="text-[11px] font-extrabold text-emerald-700">
                            ✅ ऑर्डर स्वीकृत ({pickupState.acceptedAt}) — अब पैकिंग करके नीचे बटन दबाएं:
                          </p>
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              speakField(
                                `seller-ready-${order.orderId}`,
                                'ऑर्डर पैक तैयार मार्क हो रहा है। डिलीवरी बॉय को तुरंत सूचना भेजी जा रही है।'
                              );
                              void handleMarkReadyForPickup(order);
                            }}
                            className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                          >
                            {isBusy ? (
                              <Loader2 className="w-4 h-4 animate-spin" />
                            ) : (
                              <Package className="w-4 h-4" />
                            )}
                            <span>📦 पैक तैयार है (Ready for Pickup)</span>
                          </button>
                          <FieldVoiceButton
                            fieldKey={`seller-ready-help-${order.orderId}`}
                            text="जब सामान अच्छी तरह पैक हो जाए तब पैक तैयार है बटन दबाएं ताकि डिलीवरी बॉय दुकान से पार्सल ले जा सके।"
                          />
                        </div>
                      </div>
                    ) : null}
                  </article>
                );
              })
            )}
          </div>
        )}

        {/* TAB 3: RETURNS */}
        {activeTab === 'returns' && (
          <div className="space-y-3.5">
            <h2 className="font-display font-extrabold text-base sm:text-lg text-slate-900">
              🔄 3-दिन वापसी / एक्सचेंज सूचनाएं ({myReturnOrders.length})
            </h2>
            {myReturnOrders.length === 0 ? (
              <div className="p-8 rounded-2xl bg-white border border-dashed border-teal-300 text-center space-y-1.5">
                <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
                <p className="font-display font-extrabold text-sm text-slate-900">
                  आपकी दुकान के किसी ऑर्डर पर कोई वापसी (Return) नहीं है!
                </p>
              </div>
            ) : (
              myReturnOrders.map(({ order, myItems }) => (
                <div
                  key={order.orderId}
                  className="rounded-2xl bg-white border-2 border-rose-200 p-4 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-display font-extrabold text-sm text-slate-900">
                      {order.orderId} · {order.customerName}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(order.returnRequest?.assignedDeliveryBoyName ||
                        order.returnRequest?.pickedUpByRiderName ||
                        order.assignedDeliveryBoyName ||
                        order.assignedRiderName) && (
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${
                            order.returnRequest?.deliveryStatus ===
                            'Transfer Requested'
                              ? 'bg-amber-100 border-amber-300 text-amber-950'
                              : order.returnRequest?.deliveryStatus ===
                                  'Confirmed'
                                ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                                : order.returnRequest?.deliveryStatus ===
                                    'Picked Up'
                                  ? 'bg-blue-600 border-blue-700 text-white'
                                  : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                          }`}
                        >
                          🛵 पिकअप राइडर:{' '}
                          {order.returnRequest?.assignedDeliveryBoyName ||
                            order.returnRequest?.pickedUpByRiderName ||
                            order.assignedDeliveryBoyName ||
                            order.assignedRiderName}
                          {order.returnRequest?.deliveryStatus
                            ? ` · ${order.returnRequest.deliveryStatus}`
                            : ''}
                        </span>
                      )}
                      <span className="px-2.5 py-0.5 rounded-full bg-rose-100 text-rose-900 text-[11px] font-extrabold">
                        {order.returnRequest?.status}
                      </span>
                    </div>
                  </div>
                  <p className="text-xs font-bold text-slate-700">
                    प्रकार:{' '}
                    {order.returnRequest?.requestType === 'exchange'
                      ? 'Size / Variant Exchange'
                      : 'Return & Refund'}{' '}
                    · कारण: {order.returnRequest?.reason}
                  </p>
                  {order.returnRequest?.subReason && (
                    <p className="text-xs font-extrabold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 inline-block">
                      सटीक वजह: {order.returnRequest.subReason}
                    </p>
                  )}
                  {order.returnRequest?.note && (
                    <p className="text-xs font-semibold text-slate-700">
                      ग्राहक नोट: {order.returnRequest.note}
                    </p>
                  )}
                  <div className="text-xs text-slate-600">
                    {myItems.map((it) => (
                      <p key={it.id}>
                        • {it.quantity}× {it.title} ({it.selectedSize})
                      </p>
                    ))}
                  </div>
                  {(order.returnRequest?.stockRouting ||
                    order.returnRequest?.adminSellerNote) && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1">
                      {order.returnRequest.stockRouting && (
                        <p className="font-extrabold text-slate-900">
                          स्टॉक रूटिंग:{' '}
                          {order.returnRequest.stockRouting === 'damaged_scrap'
                            ? '🗑️ Damaged / Scrap (बिक्री स्टॉक में नहीं जुड़ा)'
                            : '✅ Restock (बिक्री स्टॉक में वापस जुड़ा)'}
                          {typeof order.returnRequest.reverseShippingFee ===
                            'number' &&
                          order.returnRequest.reverseShippingFee > 0
                            ? ` · रिवर्स शिपिंग: -₹${order.returnRequest.reverseShippingFee}`
                            : ''}
                        </p>
                      )}
                      {order.returnRequest.adminSellerNote && (
                        <p className="font-bold text-amber-950">
                          एडमिन निर्देश नोट: {order.returnRequest.adminSellerNote}
                        </p>
                      )}
                    </div>
                  )}
                  {order.returnRequest?.liveInspection && (
                    <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="px-2.5 py-0.5 rounded-full bg-indigo-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1">
                          <Bot className="w-3.5 h-3.5" />
                          <span>
                            {order.returnRequest.liveInspection.conditionLabelHindi}
                          </span>
                        </span>
                        <span className="text-[11px] font-extrabold text-indigo-900">
                          स्मार्ट स्कोर: {order.returnRequest.liveInspection.confidenceScore}%
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px] font-extrabold">
                        <span
                          className={`px-2 py-1 rounded-lg border ${
                            order.returnRequest.liveInspection
                              .productMatchStatus === 'mismatched'
                              ? 'bg-red-100 border-red-300 text-red-900'
                              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          }`}
                        >
                          सामान मैच:{' '}
                          {order.returnRequest.liveInspection
                            .productMatchStatus === 'mismatched'
                            ? 'गलत ✗'
                            : 'सही ✓'}
                        </span>
                        <span
                          className={`px-2 py-1 rounded-lg border ${
                            order.returnRequest.liveInspection.hasDefectOrDamage
                              ? 'bg-amber-100 border-amber-300 text-amber-950'
                              : 'bg-white border-slate-200 text-slate-800'
                          }`}
                        >
                          टूटा-फूटा / कटा-फटा / खराबी:{' '}
                          {order.returnRequest.liveInspection.hasDefectOrDamage
                            ? 'हाँ'
                            : 'नहीं'}
                        </span>
                        <span className="px-2 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-950">
                          स्मार्ट फैसला:{' '}
                          {order.returnRequest.liveInspection.aiVerdictOption ||
                            (order.returnRequest.liveInspection
                              .aiRecommendation === 'approve'
                              ? 'Return Approve'
                              : order.returnRequest.liveInspection
                                    .aiRecommendation === 'reject'
                                ? 'Reject'
                                : 'Size-Color Exchange')}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-800">
                        🤖{' '}
                        {order.returnRequest.liveInspection.defectDetailsHindi ||
                          order.returnRequest.liveInspection.damageObservedHindi}
                      </p>
                      {order.returnRequest.requestType === 'exchange' &&
                        (order.returnRequest.preferredSize ||
                          order.returnRequest.liveInspection.selectedNewSize ||
                          order.returnRequest.liveInspection
                            .selectedNewColor) && (
                          <p className="text-[11px] font-extrabold text-blue-900">
                            🔄 एक्सचेंज विकल्प: पुराना पीस (
                            {[
                              myItems[0]?.selectedSize,
                              myItems[0]?.selectedColor,
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'Original'}
                            ) → नया पीस (
                            {[
                              order.returnRequest.liveInspection.selectedNewSize,
                              order.returnRequest.liveInspection
                                .selectedNewColor,
                            ]
                              .filter(Boolean)
                              .join(' · ') ||
                              order.returnRequest.preferredSize}
                            )
                          </p>
                        )}
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          {
                            label: '1. पूरा सामान',
                            url: order.returnRequest.liveInspection.fullItemPhotoUrl,
                          },
                          {
                            label: '2. खराबी पास से',
                            url: order.returnRequest.liveInspection.defectCloseUpPhotoUrl,
                          },
                          {
                            label: '3. टैग/पैकिंग',
                            url: order.returnRequest.liveInspection.tagPackagingPhotoUrl,
                          },
                        ]
                          .filter((item) => Boolean(item.url))
                          .map((item) => (
                            <div
                              key={item.label}
                              className="rounded-lg overflow-hidden border border-indigo-200 bg-white"
                            >
                              <img
                                src={item.url}
                                alt={item.label}
                                className="w-full h-16 object-cover"
                                loading="lazy"
                                decoding="async"
                              />
                              <span className="block text-[10px] font-bold text-center py-0.5 text-indigo-950 bg-indigo-50">
                                {item.label}
                              </span>
                            </div>
                          ))}
                      </div>
                      {order.returnRequest.liveInspection.liveVideoDataUrl && (
                        <video
                          src={order.returnRequest.liveInspection.liveVideoDataUrl}
                          controls
                          playsInline
                          className="w-full max-h-44 rounded-lg bg-black object-contain"
                        />
                      )}
                      {order.returnRequest.liveInspection.chatLog.length > 0 && (
                        <p className="text-[11px] font-semibold text-indigo-900 flex items-center gap-1">
                          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            सिस्टम व ग्राहक चैट ({order.returnRequest.liveInspection.chatLog.length} संदेश) एडमिन पैनल में संलग्न है।
                          </span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* TAB 4: PAYOUT SUMMARY */}
        {activeTab === 'payouts' && (
          <div className="space-y-4">
            <h2 className="font-display font-extrabold text-base sm:text-lg text-slate-900">
              💰 मेरी कमाई व पेआउट हिसाब (Payout Summary)
            </h2>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3.5 rounded-2xl bg-white border border-slate-200">
                <p className="text-[11px] font-bold text-slate-500">
                  डिलीवर्ड बिक्री ({payoutStats.deliveredCount} ऑर्डर)
                </p>
                <p className="font-display font-black text-lg text-slate-900 mt-1 tabular-nums">
                  {formatINR(payoutStats.deliveredGross)}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200">
                <p className="text-[11px] font-bold text-amber-800">
                  ओनर कमीशन ({activeSeller.commissionPercent}%)
                </p>
                <p className="font-display font-black text-lg text-amber-900 mt-1 tabular-nums">
                  -{formatINR(payoutStats.ownerCommission)}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-emerald-50 border-2 border-emerald-300">
                <p className="text-[11px] font-extrabold text-emerald-800">
                  आपकी कुल शुद्ध कमाई (Net Payable)
                </p>
                <p className="font-display font-black text-lg text-emerald-800 mt-1 tabular-nums">
                  {formatINR(payoutStats.netPayable)}
                </p>
              </div>
              <div className="p-3.5 rounded-2xl bg-teal-50 border border-teal-200">
                <p className="text-[11px] font-bold text-teal-800">
                  पेंडिंग / इन-ट्रांजिट बिक्री
                </p>
                <p className="font-display font-black text-lg text-teal-900 mt-1 tabular-nums">
                  {formatINR(payoutStats.processingGross)}
                </p>
              </div>
            </div>

            {(() => {
              const syncRec = storeSettings.sellersSync?.find(
                (s) => s.id === activeSeller.id
              );
              const settlementRec =
                storeSettings.sellerSettlements?.[activeSeller.id];
              return (
                <div className="p-4 rounded-2xl bg-white border border-slate-200 text-xs text-slate-700 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-extrabold text-slate-900">
                      🏦 GST व बैंक पेआउट विवरण (Seller Settlement Profile)
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(() => {
                        const meta = syncRec as
                          | { kycStatus?: string; payoutHold?: boolean }
                          | undefined;
                        if (
                          meta &&
                          ((meta.kycStatus && meta.kycStatus !== 'approved') ||
                            meta.payoutHold)
                        ) {
                          return (
                            <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-extrabold">
                              ⏳ पेआउट होल्ड (KYC पेंडिंग)
                            </span>
                          );
                        }
                        return null;
                      })()}
                      {settlementRec && (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                          ✅ सेटल्ड: {formatINR(settlementRec.settledAmount)} ({settlementRec.settledAt})
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] bg-slate-50 p-3 rounded-xl border border-slate-200">
                    <p>
                      <strong>GSTIN:</strong> {syncRec?.gstNumber || 'Unregistered / Optional'}
                    </p>
                    <p>
                      <strong>बैंक व खाताधारक:</strong>{' '}
                      {syncRec?.bankAccountHolder || activeSeller.ownerName}{' '}
                      {syncRec?.bankName ? `(${syncRec.bankName})` : ''}
                    </p>
                    <p>
                      <strong>खाता संख्या / IFSC:</strong>{' '}
                      {syncRec?.bankAccountNumber
                        ? `••••${syncRec.bankAccountNumber.slice(-4)} (${syncRec.bankIfsc || 'IFSC'})`
                        : 'KYC में बैंक विवरण जोड़ें'}
                    </p>
                    <p>
                      <strong>सेलर UPI ID:</strong> {syncRec?.sellerUpiId || 'ओनर द्वारा प्रत्यक्ष सेटलमेंट'}
                    </p>
                  </div>
                </div>
              );
            })()}

            <div className="p-4 rounded-2xl bg-white border border-slate-200 text-xs text-slate-600 space-y-1">
              <p className="font-extrabold text-slate-800">
                ℹ️ पेआउट नियम (ZivkoShop Kasganj):
              </p>
              <p>
                • ग्राहक को सफलतापूर्वक डिलीवर हुए ऑर्डर (जिन पर वापसी/रद्द नहीं है) की
                राशि में से {activeSeller.commissionPercent}% प्लेटफॉर्म कमीशन काटकर शेष
                राशि ओनर द्वारा सीधे आपको दी जाएगी।
              </p>
            </div>
          </div>
        )}
      </main>

      {/* Printable Packing Slip Modal */}
      {packingSlipTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="पैकिंग स्लिप (Packing Slip)"
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
          onClick={() => setPackingSlipTarget(null)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-3xl overflow-hidden shadow-2xl border-2 border-teal-500"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 bg-[#0F766E] text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-5 h-5 text-[#FFE500]" />
                <div>
                  <h3 className="font-display font-extrabold text-sm sm:text-base">
                    🧾 पैकिंग स्लिप (Seller Packing Slip)
                  </h3>
                  <p className="text-[11px] text-teal-100">
                    पार्सल पर चिपकाएं या प्रिंट करें
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPackingSlipTarget(null)}
                aria-label="बंद करें"
                className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3 text-xs sm:text-sm text-slate-900">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-display font-black text-base text-slate-900">
                    {activeSeller.shopName}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    {activeSeller.shopAddress}
                  </p>
                  {storeSettings.sellersSync?.find((s) => s.id === activeSeller.id)
                    ?.gstNumber && (
                    <p className="text-[11px] font-mono font-bold text-teal-800 mt-0.5">
                      GSTIN:{' '}
                      {
                        storeSettings.sellersSync.find(
                          (s) => s.id === activeSeller.id
                        )?.gstNumber
                      }
                    </p>
                  )}
                </div>
                <div className="text-right">
                  <p className="font-mono font-black text-sm text-slate-900">
                    {packingSlipTarget.order.orderId}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {packingSlipTarget.order.createdAt}
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-xl border border-slate-200 space-y-1 text-xs">
                <p className="font-extrabold text-slate-800">
                  📍 डिलीवरी पता (Ship To):
                </p>
                <p className="font-bold">{packingSlipTarget.order.customerName}</p>
                <p className="text-slate-600">
                  {packingSlipTarget.order.address}
                  {packingSlipTarget.order.landmark
                    ? `, Near ${packingSlipTarget.order.landmark}`
                    : ''}
                  , {packingSlipTarget.order.cityState} — PIN:{' '}
                  <strong>{packingSlipTarget.order.pincode}</strong>
                </p>
                <p className="text-[11px] font-bold text-slate-700">
                  पेमेंट मोड:{' '}
                  {packingSlipTarget.order.paymentSubMethod ||
                    packingSlipTarget.order.paymentMethod}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-700 font-extrabold">
                    <tr>
                      <th className="p-2.5">सामान (Item)</th>
                      <th className="p-2.5 text-center">Qty</th>
                      <th className="p-2.5 text-right">राशि</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {packingSlipTarget.myItems.map((it) => (
                      <tr key={it.id}>
                        <td className="p-2.5 font-bold">
                          {it.title}
                          {it.selectedSize ? ` · ${it.selectedSize}` : ''}
                          {it.selectedColor ? ` (${it.selectedColor})` : ''}
                        </td>
                        <td className="p-2.5 text-center font-extrabold tabular-nums">
                          {it.quantity}
                        </td>
                        <td className="p-2.5 text-right font-extrabold tabular-nums">
                          {formatINR(it.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-teal-50 font-black text-teal-950">
                    <tr>
                      <td colSpan={2} className="p-2.5 text-right">
                        कुल दुकान बिल (Subtotal):
                      </td>
                      <td className="p-2.5 text-right tabular-nums">
                        {formatINR(packingSlipTarget.mySubtotal)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>प्रिंट करें (Print Slip)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPackingSlipTarget(null)}
                  className="min-h-[44px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs sm:text-sm font-bold cursor-pointer"
                >
                  बंद करें
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {activeCallOrder && (
        <BrandedVoiceCallModal
          mode="outgoing"
          callerRole="seller"
          callerShopName={activeSeller.shopName}
          order={activeCallOrder}
          storeSettings={storeSettings}
          onClose={() => setActiveCallOrder(null)}
        />
      )}

      {/* WhatsApp-Style Top Heads-Up Incoming Call Banner for Seller */}
      {!activeCallOrder && incomingSellerCall && !incomingSellerCallAnswered && (
        <IncomingCallHeadsUpBanner
          key={`seller-headsup-${incomingSellerCall.callSessionId}`}
          incomingCall={incomingSellerCall}
          storeSettings={storeSettings}
          onAnswer={() => {
            answeredSellerCallRef.current = true;
            setIncomingSellerCallAnswered(true);
          }}
          onDecline={() => {
            const callToDecline = incomingSellerCall;
            answeredSellerCallRef.current = false;
            setIncomingSellerCallAnswered(false);
            dismissedSellerCallRef.current.add(callToDecline.callSessionId);
            setIncomingSellerCall(null);
            void declineIncomingVoiceCall(callToDecline);
          }}
        />
      )}

      {/* Full-Screen Answered Incoming Call Modal for Seller (Video for Admin Live Video Call, Voice otherwise) */}
      {!activeCallOrder && incomingSellerCall && incomingSellerCallAnswered && (
        incomingSellerCall.callMediaType === 'video' ? (
          <AdminSellerVideoCallModal
            key={incomingSellerCall.callSessionId}
            mode="incoming"
            autoAnswer
            incomingCall={incomingSellerCall}
            storeSettings={storeSettings}
            onAnswered={() => {
              answeredSellerCallRef.current = true;
            }}
            onClose={() => {
              answeredSellerCallRef.current = false;
              setIncomingSellerCallAnswered(false);
              dismissedSellerCallRef.current.add(
                incomingSellerCall.callSessionId
              );
              setIncomingSellerCall(null);
            }}
          />
        ) : (
          <BrandedVoiceCallModal
            key={incomingSellerCall.callSessionId}
            mode="incoming"
            autoAnswer
            incomingCall={incomingSellerCall}
            storeSettings={storeSettings}
            onAnswered={() => {
              answeredSellerCallRef.current = true;
            }}
            onClose={() => {
              answeredSellerCallRef.current = false;
              setIncomingSellerCallAnswered(false);
              dismissedSellerCallRef.current.add(
                incomingSellerCall.callSessionId
              );
              setIncomingSellerCall(null);
            }}
          />
        )
      )}
      {/* Sequential 4-Photo Auto-Fill Camera Modal (Scoped strictly to active color variant) */}
      {cameraTargetVariant && (
        <div className="fixed inset-0 z-[180] bg-black flex flex-col justify-between text-white">
          <div className="flex items-center justify-between gap-2 px-4 py-3 bg-black/80 border-b border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="w-4 h-4 rounded-full border border-white/60 shrink-0"
                style={getColorSwatchStyle(cameraTargetVariant)}
              />
              <div className="min-w-0">
                <p className="text-sm font-extrabold truncate">
                  {cameraTargetVariant.name} · {cameraTargetFilledCount}/4 फ़ोटो
                </p>
                <p className="text-[11px] font-bold text-[#FFE500] truncate">
                  {cameraTargetNextSlot
                    ? `अगली फ़ोटो (${cameraTargetNextMeta.stepNumber}/4): ${cameraTargetNextMeta.label}`
                    : 'सभी 4 फ़ोटो पूरी — दोबारा खींच सकते हैं'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={closeCameraQueueModal}
              aria-label="बंद करें"
              className="min-h-[38px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-extrabold flex items-center gap-1 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
              <span>हो गया</span>
            </button>
          </div>

          <div className="relative flex-1 bg-black flex items-center justify-center overflow-hidden">
            <video
              ref={cameraVideoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
            />
            {cameraCaptureFlash && (
              <div className="absolute inset-0 bg-white/75 pointer-events-none" />
            )}
            {!cameraReady && !cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/70 text-center px-6">
                <Loader2 className="w-8 h-8 animate-spin text-[#FFE500]" />
                <p className="text-xs font-bold text-white/90">
                  कैमरा शुरू हो रहा है...
                </p>
              </div>
            )}
            {cameraError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/85 text-center px-6">
                <AlertTriangle className="w-9 h-9 text-amber-400" />
                <p className="text-sm font-bold text-white max-w-xs">
                  {cameraError}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    fallbackQueueVariantIdRef.current = cameraTargetVariant.id;
                    fallbackCameraInputRef.current?.click();
                  }}
                  className="min-h-[44px] px-5 rounded-xl bg-[#D81B60] hover:bg-[#BE185D] text-white text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Camera className="w-4 h-4" />
                  <span>फ़ोन कैमरा से फ़ोटो खींचें</span>
                </button>
              </div>
            )}
            {cameraLastAssignedLabel && (
              <div className="absolute top-3 left-1/2 -translate-x-1/2 px-3 py-1 rounded-full bg-emerald-600/95 text-white text-[11px] font-extrabold shadow-lg whitespace-nowrap">
                {cameraLastAssignedLabel}
              </div>
            )}
          </div>

          <div className="px-4 pt-3 pb-5 bg-black/90 border-t border-white/10 space-y-3">
            <div className="grid grid-cols-4 gap-2">
              {FOUR_PHOTO_SLOTS.map((slot, idx) => {
                const thumb = cameraTargetVariant.slots[slot.key];
                const isActiveStep = cameraTargetNextSlot === slot.key;
                return (
                  <div
                    key={slot.key}
                    className={`rounded-lg overflow-hidden border text-center ${
                      isActiveStep
                        ? 'border-[#FFE500] ring-1 ring-[#FFE500]'
                        : thumb
                          ? 'border-emerald-400'
                          : 'border-white/20'
                    }`}
                  >
                    <div className="h-11 bg-white/10 flex items-center justify-center">
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={slot.shortLabel}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-xs font-black text-white/70">
                          {idx + 1}
                        </span>
                      )}
                    </div>
                    <p className="text-[9px] font-bold py-0.5 truncate bg-black/60 text-white/90 px-1">
                      {slot.shortLabel}
                    </p>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() =>
                  setCameraFacingMode((prev) =>
                    prev === 'environment' ? 'user' : 'environment'
                  )
                }
                className="min-h-[48px] px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>कैमरा बदलें</span>
              </button>

              <button
                type="button"
                disabled={!cameraReady && !cameraError}
                onClick={() => {
                  if (cameraError) {
                    fallbackQueueVariantIdRef.current = cameraTargetVariant.id;
                    fallbackCameraInputRef.current?.click();
                  } else {
                    handleCaptureNextQueueFrame();
                  }
                }}
                aria-label="फ़ोटो खींचें"
                className="w-16 h-16 rounded-full bg-white border-4 border-[#FFE500] flex items-center justify-center shadow-lg active:scale-95 transition-transform cursor-pointer disabled:opacity-50"
              >
                <span className="w-12 h-12 rounded-full bg-[#D81B60] flex items-center justify-center">
                  <Camera className="w-6 h-6 text-white" />
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  fallbackQueueVariantIdRef.current = cameraTargetVariant.id;
                  fallbackCameraInputRef.current?.click();
                }}
                className="min-h-[48px] px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <ImagePlus className="w-4 h-4" />
                <span>फ़ोन कैमरा</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
