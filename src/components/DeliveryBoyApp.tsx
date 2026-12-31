import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  Banknote,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Delete,
  ExternalLink,
  Gauge,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  Navigation,
  Package,
  PhoneCall,
  QrCode,
  Radio,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Square,
  Truck,
  Video,
  Volume2,
  Wallet,
  X,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  DailySettlementBatch,
  DeliveryPartnerKycApplication,
  OrderItem,
  OrderReturnRequest,
  OrderStatus,
  Product,
  RiderLiveTracking,
  StoreOrder,
  StoreSettings,
} from '../types';
import {
  bulkArchiveRiderOrdersInCloud,
  recordDeliveryAttemptFailedInCloud,
  saveOrderReturnRequestInCloud,
  updateOrderRiderLocationInCloud,
  updateOrderStatusInCloud,
} from '../utils/firebaseStoreSync';
import { generateDeliveryOtp } from '../utils/inventory';
import {
  clearInMemoryAuthToken,
  fetchServerAuthStatus,
  getInMemoryAuthToken,
  PublicRiderSummary,
  ServerAuthStatus,
  verifyPinOnServer,
  verifyServerSessionDetailed,
} from '../utils/serverAuthClient';
import { isRateLimitPaused } from '../utils/rateLimitBackoff';
import {
  playOrderDeliveredFeedback,
  unlockOrderAudio,
} from '../utils/orderSuccessSound';
import { dispatchAiSecurityAlert } from '../utils/aiSecurityMonitor';
import { BrandedVoiceCallModal } from './BrandedVoiceCallModal';
import { IncomingCallHeadsUpBanner } from './IncomingCallHeadsUpBanner';
import { TestRingtoneButton } from './TestRingtoneButton';
import {
  ActiveCallDoc,
  declineIncomingVoiceCall,
  installGlobalCallAudioUnlocker,
  maskIndianMobile,
  subscribeToDeliveryIncomingCalls,
} from '../utils/webrtcCallService';
import { requestCallNotificationPermission } from '../utils/callNotificationService';
import { DeliveryCountdownTimer } from './DeliveryCountdownTimer';
import {
  AutoActivatedDeliveryPayload,
  DeliveryKycRegistration,
} from './DeliveryKycRegistration';
import { useHindiVoiceGuide } from '../utils/hindiVoiceGuide';
import {
  FieldVoiceButton,
  HindiVoiceToggleButton,
} from './HindiVoiceGuideUI';
import { LegalPageTab, LegalPolicyPage } from './LegalPolicyPage';
import {
  DeliveryAiGuardBar,
  DeliveryAiGuardChatModal,
  getAutoDeliveryGuardAdvice,
} from './DeliveryAiGuardModal';
import {
  getReturnDropDestination,
  getStandardReturnCashInstruction,
  isDefectClaimReason,
  selectBestEligibleRider,
} from '../utils/riderDispatch';

interface DeliveryBoyAppProps {
  orders: StoreOrder[];
  products?: Product[];
  storeSettings: StoreSettings;
  onExitDeliveryApp: () => void;
  onOrderLocalSync?: (updatedOrder: StoreOrder) => void;
  onDeliveryKycSubmitted?: (application: DeliveryPartnerKycApplication) => void;
  onDeliveryAutoActivated?: (rider: AutoActivatedDeliveryPayload) => void;
  onNotifyTransferRequest?: (payload: {
    orderId: string;
    fromRiderName: string;
    toRiderName?: string;
    isReturnPickup: boolean;
    reasonNote: string;
  }) => void;
  onCloseRiderShift?: (batch: DailySettlementBatch) => void | Promise<void>;
}



function stripCopyLabel(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\s*\(\s*copy(?:\s*\d*)?\s*\)\s*/gi, ' ')
    .replace(/\s*-\s*copy(?:\s*\d*)?$/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function normalizeAddressText(raw?: string): string {
  const cleaned = stripCopyLabel(raw);
  if (!cleaned) return '';
  // Normalize ALL-CAPS or all-lower ASCII words into readable Title Case while preserving Hindi & digits
  return cleaned
    .split(/\s+/)
    .map((word) => {
      if (!/[A-Za-z]/.test(word)) return word;
      if (word.length <= 3 && /^(pin|gps|upi|cod|no\.?|rd\.?|st\.?|opp\.?|nr\.?|po\.?)$/i.test(word)) {
        return word.toUpperCase() === 'NR.' || word.toUpperCase() === 'OPP.'
          ? word[0].toUpperCase() + word.slice(1).toLowerCase()
          : word.toUpperCase();
      }
      if (word === word.toUpperCase() || word === word.toLowerCase()) {
        return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      }
      return word;
    })
    .join(' ');
}

function getVerifiedOrderCollectibleTotal(order: StoreOrder): {
  subtotal: number;
  deliveryFee: number;
  discount: number;
  collectibleAmount: number;
  itemsSum: number;
  hasItemMismatch: boolean;
} {
  const itemsSum = (order.items || []).reduce((sum, item) => {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const rate =
      Number(item.unitPrice) ||
      Math.round((Number(item.lineTotal) || 0) / qty);
    const line = Number(item.lineTotal) || rate * qty;
    return sum + Math.max(0, line);
  }, 0);
  const subtotal =
    typeof order.subtotal === 'number' && Number.isFinite(order.subtotal) && order.subtotal >= 0
      ? order.subtotal
      : itemsSum;
  const deliveryFee =
    (typeof order.deliveryCharge === 'number' && Number.isFinite(order.deliveryCharge) && order.deliveryCharge >= 0
      ? order.deliveryCharge
      : 0) +
    (typeof order.codFee === 'number' && Number.isFinite(order.codFee) && order.codFee >= 0
      ? order.codFee
      : 0);
  const discount =
    (typeof order.couponDiscount === 'number' && Number.isFinite(order.couponDiscount) && order.couponDiscount >= 0
      ? order.couponDiscount
      : 0) +
    (typeof order.walletUsedAmount === 'number' && Number.isFinite(order.walletUsedAmount) && order.walletUsedAmount >= 0
      ? order.walletUsedAmount
      : 0);
  const rawGrand = Number(order.grandTotal);
  const computedFallback = Math.max(0, Math.round(subtotal + deliveryFee - discount));
  const verifiedGrand =
    Number.isFinite(rawGrand) && rawGrand >= 0
      ? Math.round(rawGrand)
      : computedFallback;
  const collectibleAmount =
    order.paymentMethod === 'COD' ? verifiedGrand : 0;
  return {
    subtotal: Math.round(subtotal),
    deliveryFee: Math.round(deliveryFee),
    discount: Math.round(discount),
    collectibleAmount,
    itemsSum: Math.round(itemsSum),
    hasItemMismatch:
      order.paymentMethod === 'COD' &&
      Math.abs(verifiedGrand - (itemsSum + deliveryFee - discount)) > 2,
  };
}

async function compressFailurePhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 560;
        let w = img.width || 560;
        let h = img.height || 560;
        if (w > maxW) {
          h = Math.round((h * maxW) / w);
          w = maxW;
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.6));
      };
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('File read failed'));
    reader.readAsDataURL(file);
  });
}

function buildDeliveryAppShortcutUrl(): string {
  if (typeof window === 'undefined' || !window.location?.origin) {
    return '/?mode=delivery';
  }
  return `${window.location.origin.replace(/\/+$/, '')}/?mode=delivery`;
}

interface RiderPreparedMedia {
  primaryPhoto: string;
  videoFrames: string[];
  videoDataUrl?: string;
  videoDurationSec?: number;
}

async function prepareRiderMediaForAiInspect(
  file: File
): Promise<RiderPreparedMedia> {
  if (file.type.startsWith('video/')) {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.src = objectUrl;

    try {
      await new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve();
        video.onerror = () =>
          reject(
            new Error('वीडियो पढ़ा नहीं जा सका। कृपया सामान की साफ़ फ़ोटो लें।')
          );
      });

      const dur =
        video.duration && Number.isFinite(video.duration)
          ? Math.max(1, Math.round(video.duration))
          : 6;
      const sampleTimes = [0.2, dur * 0.45, Math.max(0.4, dur * 0.8)];
      const frames: string[] = [];

      for (const t of sampleTimes) {
        const clamped = Math.min(Math.max(0.05, t), Math.max(0.1, dur - 0.1));
        await new Promise<void>((resSeek) => {
          video.onseeked = () => {
            const vw = video.videoWidth || 640;
            const vh = video.videoHeight || 640;
            const maxSide = 640;
            let outW = vw;
            let outH = vh;
            if (vw > maxSide || vh > maxSide) {
              if (vw >= vh) {
                outH = Math.round((vh * maxSide) / vw);
                outW = maxSide;
              } else {
                outW = Math.round((vw * maxSide) / vh);
                outH = maxSide;
              }
            }
            const canvas = document.createElement('canvas');
            canvas.width = outW;
            canvas.height = outH;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(video, 0, 0, outW, outH);
              frames.push(canvas.toDataURL('image/jpeg', 0.6));
            }
            resSeek();
          };
          video.currentTime = clamped;
        });
      }
      URL.revokeObjectURL(objectUrl);

      if (frames.length === 0) {
        throw new Error('वीडियो से फ़्रेम नहीं निकल सका। कृपया सामान की फ़ोटो लें।');
      }

      return {
        primaryPhoto: frames[0],
        videoFrames: frames,
        videoDurationSec: dur,
      };
    } catch (err) {
      URL.revokeObjectURL(objectUrl);
      throw err;
    }
  }

  const singlePhoto = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxSide = 640;
        let outW = img.width;
        let outH = img.height;
        if (outW > maxSide || outH > maxSide) {
          if (outW >= outH) {
            outH = Math.round((outH * maxSide) / outW);
            outW = maxSide;
          } else {
            outW = Math.round((outW * maxSide) / outH);
            outH = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(img, 0, 0, outW, outH);
        resolve(canvas.toDataURL('image/jpeg', 0.6));
      };
      img.onerror = () => reject(new Error('फ़ोटो पढ़ी नहीं जा सकी।'));
      img.src = String(reader.result || '');
    };
    reader.onerror = () => reject(new Error('फ़ाइल पढ़ी नहीं जा सकी।'));
    reader.readAsDataURL(file);
  });

  return { primaryPhoto: singlePhoto, videoFrames: [] };
}

async function copyTextSafely(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback for iframe/mobile browsers
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

function isSameCalendarDay(ts: number | undefined, now: Date): boolean {
  if (!ts) return false;
  const d = new Date(ts);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export const DeliveryBoyApp: React.FC<DeliveryBoyAppProps> = ({
  orders,
  products = [],
  storeSettings,
  onExitDeliveryApp,
  onOrderLocalSync,
  onDeliveryKycSubmitted,
  onDeliveryAutoActivated,
  onNotifyTransferRequest,
  onCloseRiderShift,
}) => {
  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (p.id) map.set(p.id, p);
    }
    return map;
  }, [products]);

  const resolveItemPhoto = (item: OrderItem): string => {
    if (item.image && item.image.trim()) return item.image.trim();
    const matched = productById.get(item.productId);
    if (!matched) return '';
    const colorMatch = matched.colors?.find(
      (c) =>
        c.name.trim().toLowerCase() ===
        (item.selectedColor || '').trim().toLowerCase()
    );
    return (
      colorMatch?.image ||
      colorMatch?.photos?.[0]?.url ||
      matched.image ||
      matched.images?.[0] ||
      matched.colors?.[0]?.image ||
      ''
    );
  };
  const [isUnlocked, setIsUnlocked] = useState<boolean>(false);
  const [showKycRegistration, setShowKycRegistration] = useState(false);
  const [legalModalTab, setLegalModalTab] = useState<LegalPageTab | null>(null);
  const { speakField, stopVoice } = useHindiVoiceGuide();
  const [authStatus, setAuthStatus] = useState<ServerAuthStatus | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [selectedRiderId, setSelectedRiderId] = useState<string>(() => {
    try {
      return window.localStorage.getItem('pmm_delivery_selected_rider_id') || '';
    } catch {
      return '';
    }
  });
  const [riderIdentifierInput, setRiderIdentifierInput] = useState<string>('');
  const [activeRiderId, setActiveRiderId] = useState<string>('');
  const [activeRiderName, setActiveRiderName] = useState<string>('');
  const [activeRiderMobile, setActiveRiderMobile] = useState<string>('');
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [revocationNotice, setRevocationNotice] = useState<string>('');
  const [viewFilter, setViewFilter] = useState<
    'active' | 'return_pickups' | 'delivered_today'
  >('active');
  const [bulkArchiveBusy, setBulkArchiveBusy] = useState(false);
  const [shiftCloseConfirmOpen, setShiftCloseConfirmOpen] = useState(false);
  const [shiftCloseBusy, setShiftCloseBusy] = useState(false);
  const autoArchivedRiderRef = useRef(false);
  const [assignmentScopeFilter, setAssignmentScopeFilter] = useState<
    'all' | 'mine'
  >('all');
  const [transferOpenKey, setTransferOpenKey] = useState<string | null>(null);
  const [transferTargetRiderId, setTransferTargetRiderId] = useState<
    Record<string, string>
  >({});
  const [transferReasonDraft, setTransferReasonDraft] = useState<
    Record<string, string>
  >({});
  const [copiedAppLink, setCopiedAppLink] = useState(false);
  const [activeCallOrder, setActiveCallOrder] = useState<StoreOrder | null>(
    null
  );
  const [incomingCustomerCall, setIncomingCustomerCall] =
    useState<ActiveCallDoc | null>(null);
  const [incomingCallAnswered, setIncomingCallAnswered] = useState(false);
  const dismissedIncomingCallRef = useRef<Set<string>>(new Set());
  const answeredIncomingCallRef = useRef<boolean>(false);

  // Atomic refs so rapid keypad taps (0-9, Clear, Backspace) never drop digits
  const pinInputRef = useRef<string>('');
  const pinSubmitTimerRef = useRef<number | null>(null);
  const unlockedRiderIdRef = useRef<string | null>(null);
  const unlockedPinVersionRef = useRef<number | null>(null);

  const availableRiders = useMemo<PublicRiderSummary[]>(() => {
    if (
      Array.isArray(storeSettings.deliveryRidersSync) &&
      storeSettings.deliveryRidersSync.length > 0
    ) {
      return storeSettings.deliveryRidersSync;
    }
    return Array.isArray(authStatus?.riders) ? authStatus!.riders! : [];
  }, [storeSettings.deliveryRidersSync, authStatus]);

  const selectedRiderObj = useMemo<PublicRiderSummary | null>(() => {
    if (selectedRiderId) {
      return availableRiders.find((r) => r.id === selectedRiderId) || null;
    }
    return null;
  }, [availableRiders, selectedRiderId]);

  const expectedPinLength = Math.min(
    6,
    Math.max(
      4,
      selectedRiderObj?.pinLength || authStatus?.deliveryPinLength || 6
    )
  );

  // Auto-select first active rider if stored selection no longer exists
  useEffect(() => {
    if (availableRiders.length === 0) return;
    if (selectedRiderId && availableRiders.some((r) => r.id === selectedRiderId)) {
      return;
    }
    if (!riderIdentifierInput.trim()) {
      const firstActive =
        availableRiders.find((r) => r.active) || availableRiders[0];
      if (firstActive) {
        setSelectedRiderId(firstActive.id);
      }
    }
  }, [availableRiders, selectedRiderId, riderIdentifierInput]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const status = await fetchServerAuthStatus();
        if (!active) return;
        setAuthStatus(status);
        if (getInMemoryAuthToken('delivery')) {
          const check = await verifyServerSessionDetailed('delivery');
          if (!active) return;
          if (check.valid) {
            unlockedRiderIdRef.current = check.riderId || null;
            unlockedPinVersionRef.current =
              check.pinVersion ?? status.deliveryPinVersion ?? 1;
            setActiveRiderId(check.riderId || '');
            if (check.riderName) setActiveRiderName(check.riderName);
            if (check.riderMobile) setActiveRiderMobile(check.riderMobile);
            setIsUnlocked(true);
          } else {
            clearInMemoryAuthToken('delivery');
            setIsUnlocked(false);
            if (check.reason === 'pin_rotated') {
              setRevocationNotice(
                '🔐 ओनर ने आपका व्यक्तिगत PIN बदल दिया है! कृपया नया PIN दर्ज करें।'
              );
            } else if (check.reason === 'rider_blocked') {
              setRevocationNotice(
                '🚫 आपका डिलीवरी एक्सेस ओनर द्वारा बंद (Blocked) कर दिया गया है।'
              );
            } else if (check.reason === 'rider_removed') {
              setRevocationNotice(
                '🚫 आपका डिलीवरी अकाउंट ओनर द्वारा हटा दिया गया है।'
              );
            }
          }
        }
      } finally {
        if (active) setAuthChecking(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (pinSubmitTimerRef.current !== null) {
        window.clearTimeout(pinSubmitTimerRef.current);
      }
      stopVoice();
    };
  }, [stopVoice]);

  // Active Live GPS Tracking state (strictly one active order at a time)
  const [trackingOrderId, setTrackingOrderId] = useState<string | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [lastSyncText, setLastSyncText] = useState<string>('');
  const [liveCoordsPreview, setLiveCoordsPreview] =
    useState<RiderLiveTracking | null>(null);

  // Per-order status, OTP, payment collection & AI Guard state
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);
  const [confirmDeliverModalOrder, setConfirmDeliverModalOrder] =
    useState<StoreOrder | null>(null);
  const [otpInputByOrder, setOtpInputByOrder] = useState<
    Record<string, string>
  >({});
  const [otpErrorByOrder, setOtpErrorByOrder] = useState<
    Record<string, string>
  >({});
  const [otpMismatchByOrder, setOtpMismatchByOrder] = useState<
    Record<string, boolean>
  >({});
  const [paymentChoiceByOrder, setPaymentChoiceByOrder] = useState<
    Record<string, 'COD Cash' | 'UPI / QR' | 'Prepaid'>
  >({});
  const [attemptFailedOrderId, setAttemptFailedOrderId] = useState<
    string | null
  >(null);
  const [attemptFailedPhotoByOrder, setAttemptFailedPhotoByOrder] = useState<
    Record<string, string>
  >({});
  const [returnHandoverChecked, setReturnHandoverChecked] = useState<
    Record<string, boolean>
  >(() => {
    try {
      const raw = localStorage.getItem('zivko_rider_return_handover_v1');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });
  const toggleReturnHandover = (orderId: string) => {
    setReturnHandoverChecked((prev) => {
      const next = { ...prev, [orderId]: !prev[orderId] };
      try {
        localStorage.setItem(
          'zivko_rider_return_handover_v1',
          JSON.stringify(next)
        );
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };
  const [aiGuardModalOrder, setAiGuardModalOrder] =
    useState<StoreOrder | null>(null);
  const [isAiGuardChatOpen, setIsAiGuardChatOpen] = useState(false);
  // Reverse Pickup doorstep inspection & 4-digit Pickup OTP verification state
  const [activePickupOrderId, setActivePickupOrderId] = useState<string | null>(
    null
  );
  const [pickupConditionChecked, setPickupConditionChecked] = useState(false);
  const [pickupOtpInput, setPickupOtpInput] = useState('');
  const [pickupOtpError, setPickupOtpError] = useState('');
  const [zoomedPickupPhotoUrl, setZoomedPickupPhotoUrl] = useState<
    string | null
  >(null);
  const [riderInspectPhotoByOrder, setRiderInspectPhotoByOrder] = useState<
    Record<string, string>
  >({});
  const [riderInspectLoadingByOrder, setRiderInspectLoadingByOrder] = useState<
    Record<string, boolean>
  >({});
  const [riderInspectErrorByOrder, setRiderInspectErrorByOrder] = useState<
    Record<string, string>
  >({});
  const [riderInspectReportByOrder, setRiderInspectReportByOrder] = useState<
    Record<
      string,
      {
        detectedCategoryHindi?: string;
        productMatchStatus: 'matched' | 'mismatched';
        hasDefectOrDamage: boolean;
        defectDetailsHindi: string;
        aiVerdictOption:
          | 'Return Approve'
          | 'Size-Color Exchange'
          | 'Exchange Only'
          | 'Reject';
        conditionLabelHindi: string;
        damageObservedHindi: string;
        confidenceScore: number;
        tagAndPackagingVisible: boolean;
      }
    >
  >({});
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const watchIdRef = useRef<number | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const lastPushRef = useRef<number>(0);
  const trackingOrderIdRef = useRef<string | null>(null);
  const ordersRef = useRef<StoreOrder[]>(orders);
  const latestCoordsRef = useRef<{
    lat: number;
    lng: number;
    speedKmh: number;
    accuracy: number;
    heading?: number;
  } | null>(null);

  useEffect(() => {
    ordersRef.current = orders;
  }, [orders]);

  useEffect(() => {
    trackingOrderIdRef.current = trackingOrderId;
  }, [trackingOrderId]);

  const showNotice = (msg: string) => {
    setStatusFeedback(msg);
    window.setTimeout(() => {
      setStatusFeedback((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  // Stop any GPS watchers on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (heartbeatRef.current !== null) {
        window.clearInterval(heartbeatRef.current);
      }
    };
  }, []);

  // REAL-TIME PER-RIDER SESSION REVOCATION: Immediately kick out ONLY the affected rider
  // if Owner blocks THIS rider, changes THIS rider's PIN, or removes THIS rider!
  useEffect(() => {
    if (!isUnlocked) return;

    const syncList = storeSettings.deliveryRidersSync;
    const myRiderId = unlockedRiderIdRef.current;

    let revokeMessage: string | null = null;

    if (Array.isArray(syncList) && syncList.length > 0 && myRiderId) {
      const myRecord = syncList.find((r) => r.id === myRiderId);
      if (!myRecord) {
        if (myRiderId !== 'rider_owner_pankaj') {
          revokeMessage = '🚫 आपका डिलीवरी अकाउंट ओनर द्वारा हटा दिया गया है।';
        }
      } else if (!myRecord.active) {
        revokeMessage =
          '🚫 आपका डिलीवरी एक्सेस ओनर द्वारा तुरंत बंद (Blocked) कर दिया गया है।';
      } else if (
        unlockedPinVersionRef.current !== null &&
        myRecord.pinVersion > unlockedPinVersionRef.current
      ) {
        revokeMessage =
          '🔐 ओनर ने आपका व्यक्तिगत PIN बदल दिया है! पुराना सेशन बंद — कृपया नया PIN दर्ज करें।';
      }
    }

    if (revokeMessage) {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (heartbeatRef.current !== null) {
        window.clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
      setTrackingOrderId(null);
      trackingOrderIdRef.current = null;
      clearInMemoryAuthToken('delivery');
      unlockedRiderIdRef.current = null;
      unlockedPinVersionRef.current = null;
      pinInputRef.current = '';
      setPinInput('');
      setIsUnlocked(false);
      setRevocationNotice(revokeMessage);
      void fetchServerAuthStatus().then(setAuthStatus);
    }
  }, [isUnlocked, storeSettings.deliveryRidersSync]);

  // SERVER SESSION HEARTBEAT: Periodically & on window focus verify token with server
  useEffect(() => {
    if (!isUnlocked) return;
    let cancelled = false;

    const revalidate = async () => {
      if (isRateLimitPaused()) return;
      const check = await verifyServerSessionDetailed('delivery');
      if (cancelled || check.valid) return;
      if (check.reason === 'network') return;

      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (heartbeatRef.current !== null) {
        window.clearInterval(heartbeatRef.current);
        heartbeatRef.current = null;
      }
      setTrackingOrderId(null);
      trackingOrderIdRef.current = null;
      clearInMemoryAuthToken('delivery');
      unlockedRiderIdRef.current = null;
      unlockedPinVersionRef.current = null;
      pinInputRef.current = '';
      setPinInput('');
      setIsUnlocked(false);
      setRevocationNotice(
        check.reason === 'rider_blocked'
          ? '🚫 आपका डिलीवरी एक्सेस ओनर द्वारा बंद (Blocked) कर दिया गया है।'
          : check.reason === 'rider_removed'
            ? '🚫 आपका डिलीवरी अकाउंट ओनर द्वारा हटा दिया गया है।'
            : '🔐 ओनर ने आपका व्यक्तिगत PIN बदल दिया है! पुराना सेशन बंद — कृपया नया PIN दर्ज करें।'
      );
      const nextStatus = await fetchServerAuthStatus();
      if (!cancelled) setAuthStatus(nextStatus);
    };

    const intervalId = window.setInterval(() => {
      void revalidate();
    }, 12000);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void revalidate();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [isUnlocked]);

  const stopGpsWatch = async (markInactiveInCloud = true) => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (heartbeatRef.current !== null) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }

    const activeId = trackingOrderIdRef.current;
    setTrackingOrderId(null);
    trackingOrderIdRef.current = null;

    if (markInactiveInCloud && activeId && latestCoordsRef.current) {
      const targetOrder = ordersRef.current.find((o) => o.orderId === activeId);
      const latest = latestCoordsRef.current;
      const nowTimeLabel = new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const inactivePayload: RiderLiveTracking = {
        lat: Number(latest.lat.toFixed(6)),
        lng: Number(latest.lng.toFixed(6)),
        speedKmh: 0,
        accuracy: Math.round(latest.accuracy),
        heading: latest.heading,
        isTracking: false,
        updatedAtTimestamp: Date.now(),
        updatedAtLabel: nowTimeLabel,
      };
      setLiveCoordsPreview(inactivePayload);
      await updateOrderRiderLocationInCloud(
        activeId,
        inactivePayload,
        nowTimeLabel
      );
      if (targetOrder) {
        onOrderLocalSync?.({
          ...targetOrder,
          riderLiveTracking: inactivePayload,
        });
      }
    }
  };

  const pushPositionToFirestore = async (
    targetOrderId: string,
    coords: {
      lat: number;
      lng: number;
      speedKmh: number;
      accuracy: number;
      heading?: number;
    },
    force = false
  ) => {
    const currentOrder = ordersRef.current.find(
      (o) => o.orderId === targetOrderId
    );
    if (!currentOrder) return;

    const nowMs = Date.now();
    if (!force && nowMs - lastPushRef.current < 4800) {
      return;
    }
    lastPushRef.current = nowMs;

    const nowTimeLabel = new Date(nowMs).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const nowDateTimeLabel = new Date(nowMs).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const trackingPayload: RiderLiveTracking = {
      lat: Number(coords.lat.toFixed(6)),
      lng: Number(coords.lng.toFixed(6)),
      speedKmh: coords.speedKmh,
      accuracy: Math.round(coords.accuracy),
      heading: coords.heading,
      isTracking: true,
      updatedAtTimestamp: nowMs,
      updatedAtLabel: nowTimeLabel,
    };

    const shouldAdvance =
      currentOrder.status === 'Order Placed' ||
      currentOrder.status === 'Packed' ||
      currentOrder.status === 'Shipped';

    const nextStatus: OrderStatus | undefined = shouldAdvance
      ? 'Out for Delivery'
      : undefined;
    const ensuredOtp =
      nextStatus === 'Out for Delivery'
        ? currentOrder.deliveryOtp || generateDeliveryOtp()
        : undefined;
    const nextStageTimestamps = nextStatus
      ? {
          ...(currentOrder.stageTimestamps || {
            'Order Placed': currentOrder.createdAt,
          }),
          'Out for Delivery': nowDateTimeLabel,
        }
      : undefined;

    setLiveCoordsPreview(trackingPayload);
    setLastSyncText(nowTimeLabel);

    await updateOrderRiderLocationInCloud(
      currentOrder.orderId,
      trackingPayload,
      nowDateTimeLabel,
      nextStatus
        ? {
            status: nextStatus,
            stageTimestamps: nextStageTimestamps,
            ...(ensuredOtp ? { deliveryOtp: ensuredOtp } : {}),
          }
        : undefined
    );

    onOrderLocalSync?.({
      ...currentOrder,
      riderLiveTracking: trackingPayload,
      updatedAt: nowDateTimeLabel,
      ...(nextStatus ? { status: nextStatus } : {}),
      ...(ensuredOtp ? { deliveryOtp: ensuredOtp } : {}),
      ...(nextStageTimestamps ? { stageTimestamps: nextStageTimestamps } : {}),
    });
  };

  const handleToggleLiveGps = async (order: StoreOrder) => {
    setGpsError(null);
    if (trackingOrderId === order.orderId) {
      await stopGpsWatch(true);
      showNotice(`ऑर्डर ${order.orderId} की लाइव लोकेशन बंद कर दी गई है।`);
      return;
    }

    if (!('geolocation' in navigator)) {
      setGpsError(
        'इस डिवाइस/ब्राउज़र में GPS लोकेशन उपलब्ध नहीं है। कृपया मोबाइल फ़ोन पर खोलें।'
      );
      return;
    }

    // Stop any previous order's tracking before starting a new one
    if (trackingOrderId) {
      await stopGpsWatch(true);
    }

    setTrackingOrderId(order.orderId);
    trackingOrderIdRef.current = order.orderId;
    lastPushRef.current = 0;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        setGpsError(null);
        const speedMs =
          typeof position.coords.speed === 'number' &&
          Number.isFinite(position.coords.speed) &&
          position.coords.speed >= 0
            ? position.coords.speed
            : 0;
        const parsed = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          speedKmh: Math.round(speedMs * 3.6),
          accuracy: position.coords.accuracy || 12,
          heading:
            typeof position.coords.heading === 'number' &&
            Number.isFinite(position.coords.heading)
              ? Math.round(position.coords.heading)
              : undefined,
        };
        latestCoordsRef.current = parsed;
        void pushPositionToFirestore(
          order.orderId,
          parsed,
          lastPushRef.current === 0
        );
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError(
            'GPS लोकेशन की अनुमति नहीं मिली। कृपया ब्राउज़र में Location Allow करें।'
          );
          void stopGpsWatch(false);
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsError(
            'GPS सिग्नल नहीं मिल रहा। कृपया फ़ोन का Location / GPS ऑन करें।'
          );
        } else {
          setGpsError('मज़बूत GPS सिग्नल का इंतज़ार है...');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 15000,
      }
    );

    heartbeatRef.current = window.setInterval(() => {
      if (latestCoordsRef.current && trackingOrderIdRef.current === order.orderId) {
        void pushPositionToFirestore(
          order.orderId,
          latestCoordsRef.current,
          true
        );
      }
    }, 5000);

    showNotice(
      `📍 ${order.orderId} के लिए लाइव GPS चालू हो गया — ग्राहक और ओनर अब मैप पर देख सकते हैं!`
    );
  };

  const handleMarkOutForDelivery = async (order: StoreOrder) => {
    setUpdatingOrderId(order.orderId);
    try {
      const nowLabel = new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const ensuredOtp = order.deliveryOtp || generateDeliveryOtp();
      const nextStageTimestamps = {
        ...(order.stageTimestamps || { 'Order Placed': order.createdAt }),
        'Out for Delivery': nowLabel,
      };
      await updateOrderStatusInCloud(order.orderId, 'Out for Delivery', nowLabel, {
        stageTimestamps: nextStageTimestamps,
        deliveryOtp: ensuredOtp,
        assignedRiderId: activeRiderId || undefined,
        assignedRiderName: activeRiderName || undefined,
      });
      onOrderLocalSync?.({
        ...order,
        status: 'Out for Delivery',
        deliveryOtp: ensuredOtp,
        updatedAt: nowLabel,
        stageTimestamps: nextStageTimestamps,
        assignedRiderId: activeRiderId || order.assignedRiderId,
        assignedRiderName: activeRiderName || order.assignedRiderName,
      });
      showNotice(
        `🚚 ऑर्डर ${order.orderId} "रास्ते में है (Out for Delivery)" अपडेट हो गया व ग्राहक को 4-अंकों का डिलीवरी OTP भेज दिया गया!`
      );
      speakField(
        `out-for-del-${order.orderId}`,
        'ऑर्डर रास्ते में अपडेट हो गया है। Google Maps से रास्ता देखें और ज़रूरत पड़े तो ग्राहक को कॉल करें।'
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleMarkReachedCustomer = async (order: StoreOrder) => {
    setUpdatingOrderId(order.orderId);
    try {
      const nowLabel = new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const ensuredOtp = order.deliveryOtp || generateDeliveryOtp();
      const nextStatus: OrderStatus =
        order.status === 'Out for Delivery' ? order.status : 'Out for Delivery';
      const nextStageTimestamps = {
        ...(order.stageTimestamps || { 'Order Placed': order.createdAt }),
        ...(nextStatus === 'Out for Delivery' &&
        !order.stageTimestamps?.['Out for Delivery']
          ? { 'Out for Delivery': nowLabel }
          : {}),
      };
      const note = `🛵 डिलीवरी राइडर आपके दरवाज़े पर पहुँच गए हैं (${nowLabel})${
        activeRiderName ? ` · ${activeRiderName}` : ''
      }`;
      await updateOrderStatusInCloud(order.orderId, nextStatus, nowLabel, {
        stageTimestamps: nextStageTimestamps,
        deliveryOtp: ensuredOtp,
        reachedCustomerAt: nowLabel,
        trackingLocationNote: note,
        assignedRiderId: activeRiderId || undefined,
        assignedRiderName: activeRiderName || undefined,
      });
      onOrderLocalSync?.({
        ...order,
        status: nextStatus,
        deliveryOtp: ensuredOtp,
        reachedCustomerAt: nowLabel,
        trackingLocationNote: note,
        updatedAt: nowLabel,
        stageTimestamps: nextStageTimestamps,
        assignedRiderId: activeRiderId || order.assignedRiderId,
        assignedRiderName: activeRiderName || order.assignedRiderName,
      });
      showNotice(
        `📍 ${order.orderId}: ग्राहक को दरवाज़े पर पहुँचने की सूचना भेज दी गई है! अब पेमेंट व 4-अंकों का OTP डालें।`
      );
      speakField(
        `reached-${order.orderId}`,
        `पहले ग्राहक को पार्सल दें, फिर उनसे पेमेंट लें और उनका 4 अंकों का ओ टी पी नीचे बॉक्स में डालें।`
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const DELIVERY_ATTEMPT_REASONS = [
    'ग्राहक ने मना कर दिया (Customer Refused)',
    'पता गलत है (Wrong Address)',
    'पार्सल डैमेज है (Damaged Parcel)',
    'बाद में डिलीवरी (Reschedule)',
  ];

  const handleRecordAttemptFailed = async (
    order: StoreOrder,
    reason: string
  ) => {
    setUpdatingOrderId(order.orderId);
    try {
      const nowMs = Date.now();
      const nowLabel = new Date(nowMs).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const nextCount = (order.deliveryAttemptFailedCount || 0) + 1;
      const archivedBy = activeRiderId || activeRiderName || 'rider';
      const proofPhoto = attemptFailedPhotoByOrder[order.orderId];
      await recordDeliveryAttemptFailedInCloud(
        order.orderId,
        reason,
        nowLabel,
        nextCount,
        {
          photoUrl: proofPhoto || undefined,
          riderArchived: true,
          riderArchivedAt: nowMs,
          riderArchivedReason: `प्रयास विफल: ${reason}`,
          riderArchivedBy: archivedBy,
        }
      );
      onOrderLocalSync?.({
        ...order,
        deliveryAttemptFailedCount: nextCount,
        lastDeliveryAttemptReason: reason,
        lastDeliveryAttemptAt: nowLabel,
        lastDeliveryAttemptPhotoUrl:
          proofPhoto || order.lastDeliveryAttemptPhotoUrl,
        updatedAt: nowLabel,
        riderArchived: true,
        riderArchivedAt: nowMs,
        riderArchivedReason: `प्रयास विफल: ${reason}`,
        riderArchivedBy: archivedBy,
      });
      setAttemptFailedOrderId(null);
      setAttemptFailedPhotoByOrder((prev) => {
        const next = { ...prev };
        delete next[order.orderId];
        return next;
      });
      showNotice(
        `⚠️ ऑर्डर ${order.orderId}: "${reason}" दर्ज कर History में भेजा गया — ओनर व ग्राहक को तुरंत अपडेट दिख जाएगा।`
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleConfirmDelivered = async (order: StoreOrder) => {
    const isCodOrder = order.paymentMethod === 'COD';
    const selectedPayMode =
      paymentChoiceByOrder[order.orderId] ||
      (isCodOrder ? undefined : 'Prepaid');

    if (isCodOrder && !selectedPayMode) {
      setOtpErrorByOrder((prev) => ({
        ...prev,
        [order.orderId]:
          'कृपया पहले पेमेंट चुनें: "COD Cash मिला" या "UPI-QR से मिला"।',
      }));
      speakField(
        `pay-req-${order.orderId}`,
        'कृपया पहले पेमेंट का तरीका चुनें — सी ओ डी कैश मिला या यू पी आई क्यू आर से मिला।',
        true
      );
      return;
    }

    const expectedOtp = String(order.deliveryOtp || '').trim();
    const entered = (otpInputByOrder[order.orderId] || '')
      .replace(/\D/g, '')
      .trim();

    if (expectedOtp.length !== 4) {
      const freshOtp = generateDeliveryOtp();
      const nowLabel = new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      await updateOrderStatusInCloud(
        order.orderId,
        order.status === 'Delivered' ? 'Out for Delivery' : order.status,
        nowLabel,
        { deliveryOtp: freshOtp }
      );
      onOrderLocalSync?.({
        ...order,
        deliveryOtp: freshOtp,
        updatedAt: nowLabel,
      });
      setOtpErrorByOrder((prev) => ({
        ...prev,
        [order.orderId]:
          'गलत OTP! ग्राहक के "My Orders" में 4-अंकों का OTP भेज दिया गया है — कृपया ग्राहक से सही OTP पूछें।',
      }));
      speakField(
        `otp-gen-${order.orderId}`,
        'ग्राहक के ऐप में 4 अंकों का ओ टी पी भेजा गया है। कृपया ग्राहक से सही ओ टी पी पूछकर डालें।',
        true
      );
      return;
    }

    if (entered.length !== 4 || entered !== expectedOtp) {
      const failKey = `pmm_del_otp_fails_${order.orderId}`;
      const fails = Number(sessionStorage.getItem(failKey) || '0') + 1;
      sessionStorage.setItem(failKey, String(fails));
      if (fails >= 3) {
        void dispatchAiSecurityAlert(
          {
            role: 'delivery',
            userId: activeRiderId || undefined,
            name: activeRiderName || 'Delivery Partner',
            mobile: activeRiderMobile || order.customerMobile,
            reason: `ऑर्डर ${order.orderId} पर लगातार ${fails} बार गलत Delivery OTP दर्ज`,
            details: `Customer: ${order.customerName} (+91 ${order.customerMobile}) | Total: ₹${order.grandTotal}`,
            severity: 'high',
            cooldownKey: `del_otp_fail_${order.orderId}`,
          },
          storeSettings
        );
      }
      setOtpMismatchByOrder((prev) => ({
        ...prev,
        [order.orderId]: true,
      }));
      setOtpErrorByOrder((prev) => ({
        ...prev,
        [order.orderId]: 'गलत OTP! कृपया ग्राहक से सही OTP पूछें।',
      }));
      speakField(
        `otp-err-${order.orderId}`,
        'डिलीवरी गाइड चेतावनी: ओ टी पी मैच नहीं हुआ! बिना सही ओ टी पी के पार्सल न दें।',
        true
      );
      return;
    }

    sessionStorage.removeItem(`pmm_del_otp_fails_${order.orderId}`);

    const finalPayMode: 'COD Cash' | 'UPI / QR' | 'Prepaid' =
      selectedPayMode || (isCodOrder ? 'COD Cash' : 'Prepaid');
    const otpVerified = true;

    setOtpErrorByOrder((prev) => ({ ...prev, [order.orderId]: '' }));
    setOtpMismatchByOrder((prev) => ({ ...prev, [order.orderId]: false }));
    unlockOrderAudio();
    setUpdatingOrderId(order.orderId);
    try {
      playOrderDeliveredFeedback();
      if (trackingOrderId === order.orderId) {
        await stopGpsWatch(true);
      }
      const nowMs = Date.now();
      const nowLabel = new Date(nowMs).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const nextStageTimestamps = {
        ...(order.stageTimestamps || { 'Order Placed': order.createdAt }),
        Delivered: nowLabel,
      };
      const collectedCash = isCodOrder && finalPayMode === 'COD Cash';
      const resolvedRiderId =
        activeRiderId || order.assignedDeliveryBoyId || order.assignedRiderId;
      const resolvedRiderName =
        activeRiderName ||
        order.assignedDeliveryBoyName ||
        order.assignedRiderName;
      const archivedBy = activeRiderId || activeRiderName || 'rider';
      await updateOrderStatusInCloud(order.orderId, 'Delivered', nowLabel, {
        stageTimestamps: nextStageTimestamps,
        deliveredAt: nowMs,
        riderArchived: true,
        riderArchivedAt: nowMs,
        riderArchivedReason: 'Delivered',
        riderArchivedBy: archivedBy,
        deliveryOtp: expectedOtp || undefined,
        deliveryOtpVerified: otpVerified,
        deliveryOtpVerifiedAt: otpVerified ? nowLabel : undefined,
        deliveryPaymentCollectionMode: finalPayMode,
        deliveryStatus: 'Delivered',
        assignedDeliveryBoyId: resolvedRiderId || undefined,
        assignedDeliveryBoyName: resolvedRiderName || undefined,
        deliveredByRiderId: activeRiderId || undefined,
        deliveredByRiderName: activeRiderName || undefined,
        deliveredByRiderMobile: activeRiderMobile || undefined,
        codCollectedByRiderId:
          collectedCash && activeRiderId ? activeRiderId : undefined,
        codCollectedByRiderName:
          collectedCash && activeRiderName ? activeRiderName : undefined,
      });
      const stoppedTrack = order.riderLiveTracking
        ? { ...order.riderLiveTracking, isTracking: false, speedKmh: 0 }
        : undefined;
      if (stoppedTrack) {
        await updateOrderRiderLocationInCloud(
          order.orderId,
          stoppedTrack,
          nowLabel
        );
      }
      onOrderLocalSync?.({
        ...order,
        status: 'Delivered',
        updatedAt: nowLabel,
        deliveredAt: nowMs,
        riderArchived: true,
        riderArchivedAt: nowMs,
        riderArchivedReason: 'Delivered',
        riderArchivedBy: archivedBy,
        stageTimestamps: nextStageTimestamps,
        riderLiveTracking: stoppedTrack,
        deliveryOtpVerified: otpVerified,
        deliveryOtpVerifiedAt: otpVerified ? nowLabel : undefined,
        deliveryPaymentCollectionMode: finalPayMode,
        deliveryStatus: 'Delivered',
        assignedDeliveryBoyId: resolvedRiderId,
        assignedDeliveryBoyName: resolvedRiderName,
        deliveredByRiderId: activeRiderId || order.deliveredByRiderId,
        deliveredByRiderName: activeRiderName || order.deliveredByRiderName,
        deliveredByRiderMobile:
          activeRiderMobile || order.deliveredByRiderMobile,
        codCollectedByRiderId:
          collectedCash && activeRiderId
            ? activeRiderId
            : order.codCollectedByRiderId,
        codCollectedByRiderName:
          collectedCash && activeRiderName
            ? activeRiderName
            : order.codCollectedByRiderName,
      });
      setConfirmDeliverModalOrder(null);
      setOtpInputByOrder((prev) => ({ ...prev, [order.orderId]: '' }));
      setOtpErrorByOrder((prev) => ({ ...prev, [order.orderId]: '' }));
      setOtpMismatchByOrder((prev) => ({ ...prev, [order.orderId]: false }));
      showNotice(
        `✅ ऑर्डर ${order.orderId} डिलीवर हो गया (${finalPayMode}) — एक्टिव सूची से हटाकर "पूरे हुए ऑर्डर / History" में सेव किया गया।`
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  // Strict Role Isolation: Completed, cancelled, returned, refunded, or archived orders never appear in active rider queue
  const isOrderClosedForRider = (o: StoreOrder): boolean =>
    Boolean(
      o.archived ||
        o.riderArchived ||
        o.status === 'Delivered' ||
        o.status === 'Cancelled' ||
        o.status === 'Refund Initiated' ||
        o.status === 'Replacement Ordered' ||
        o.deliveryStatus === 'Delivered' ||
        o.returnRequest?.status === 'Picked Up' ||
        o.returnRequest?.status === 'Completed'
    );

  const activeDeliveryOrders = useMemo(() => {
    const priority: Record<OrderStatus, number> = {
      'Out for Delivery': 0,
      Shipped: 1,
      Packed: 2,
      'Order Placed': 3,
      Delivered: 9,
      Cancelled: 10,
      'Refund Initiated': 11,
      'Replacement Ordered': 12,
    };
    return orders
      .filter((o) => !isOrderClosedForRider(o))
      .sort((a, b) => {
        const diff = (priority[a.status] ?? 5) - (priority[b.status] ?? 5);
        if (diff !== 0) return diff;
        return (b.createdTimestamp || 0) - (a.createdTimestamp || 0);
      });
  }, [orders]);

  const riderHistoryOrders = useMemo(() => {
    return orders
      .filter((o) => isOrderClosedForRider(o))
      .sort((a, b) => {
        const tB =
          b.riderArchivedAt ||
          b.deliveredAt ||
          b.cancelledTimestamp ||
          b.returnRequest?.pickedUpTimestamp ||
          b.createdTimestamp ||
          0;
        const tA =
          a.riderArchivedAt ||
          a.deliveredAt ||
          a.cancelledTimestamp ||
          a.returnRequest?.pickedUpTimestamp ||
          a.createdTimestamp ||
          0;
        return tB - tA;
      });
  }, [orders]);

  const unarchivedCompletedForRider = useMemo(
    () => riderHistoryOrders.filter((o) => !o.riderArchived),
    [riderHistoryOrders]
  );

  const handleBulkArchiveRiderHistory = async (silent = false) => {
    const targets = unarchivedCompletedForRider;
    if (targets.length === 0 || bulkArchiveBusy) return;
    setBulkArchiveBusy(true);
    try {
      const nowMs = Date.now();
      const archivedBy = activeRiderId || activeRiderName || 'rider-auto';
      const ids = targets.map((o) => o.orderId);
      await bulkArchiveRiderOrdersInCloud(
        ids,
        nowMs,
        'Completed / Stale Order Archived',
        archivedBy
      );
      for (const order of targets) {
        onOrderLocalSync?.({
          ...order,
          riderArchived: true,
          riderArchivedAt: nowMs,
          riderArchivedReason:
            order.riderArchivedReason ||
            (order.status === 'Delivered'
              ? 'Delivered'
              : order.status === 'Cancelled'
                ? 'Cancelled'
                : order.returnRequest?.status === 'Picked Up'
                  ? 'Return Picked Up'
                  : 'Stale Order Archived'),
          riderArchivedBy: archivedBy,
        });
      }
      if (!silent) {
        showNotice(
          `🧹 ${ids.length} पूरे/पुराने ऑर्डर History में सुरक्षित आर्काइव हो गए।`
        );
      }
    } finally {
      setBulkArchiveBusy(false);
    }
  };

  // One-time automatic bulk-archive of pre-existing delivered/cancelled/returned orders from the active rider view
  useEffect(() => {
    if (!isUnlocked || autoArchivedRiderRef.current) return;
    if (unarchivedCompletedForRider.length === 0) return;
    autoArchivedRiderRef.current = true;
    void handleBulkArchiveRiderHistory(true);
  }, [isUnlocked, unarchivedCompletedForRider.length]);

  // ऑटो-सुरक्षा अलर्ट delay & failed-attempt monitor for active deliveries
  useEffect(() => {
    if (!isUnlocked || activeDeliveryOrders.length === 0) return;
    const now = Date.now();
    for (const order of activeDeliveryOrders) {
      const targetExpired =
        typeof order.deliveryTargetTimestamp === 'number' &&
        order.deliveryTargetTimestamp > 0 &&
        now > order.deliveryTargetTimestamp + 15 * 60 * 1000;
      const repeatedFails = (order.deliveryAttemptFailedCount || 0) >= 2;
      if (targetExpired || repeatedFails) {
        void dispatchAiSecurityAlert(
          {
            role: 'delivery',
            userId: activeRiderId || order.assignedRiderId || undefined,
            name:
              activeRiderName ||
              order.assignedRiderName ||
              'Delivery Partner',
            mobile: activeRiderMobile || order.customerMobile,
            reason: repeatedFails
              ? `ऑर्डर ${order.orderId}: ${order.deliveryAttemptFailedCount} बार डिलीवरी विफल (${order.lastDeliveryAttemptReason || 'Delivery Failed'})`
              : `ऑर्डर ${order.orderId}: डिलीवरी निर्धारित समय से देरी हो रही है`,
            details: `Customer: ${order.customerName} (+91 ${order.customerMobile}) | Status: ${order.status}`,
            severity: 'warning',
            cooldownKey: `del_delay_${order.orderId}_${repeatedFails ? 'fail' : 'late'}`,
            cooldownMs: 12 * 60 * 60 * 1000,
          },
          storeSettings
        );
      }
    }
  }, [
    isUnlocked,
    activeDeliveryOrders,
    activeRiderId,
    activeRiderName,
    activeRiderMobile,
    storeSettings,
  ]);

  const lastClosedBatchForRider = useMemo(() => {
    const batches = storeSettings.dailySettlementBatches || [];
    const matching = batches.filter((b) =>
      activeRiderId
        ? b.riderId === activeRiderId
        : activeRiderName
          ? b.riderName.trim().toLowerCase() === activeRiderName.trim().toLowerCase()
          : true
    );
    if (matching.length === 0) return null;
    return matching.sort((a, b) => (b.closedAtMs || 0) - (a.closedAtMs || 0))[0];
  }, [storeSettings.dailySettlementBatches, activeRiderId, activeRiderName]);

  const shiftCutoffMs = lastClosedBatchForRider?.closedAtMs || 0;

  const deliveredTodayOrders = useMemo(() => {
    const now = new Date();
    return orders
      .filter((o) => {
        if (o.status !== 'Delivered') return false;
        const ts = o.deliveredAt || o.createdTimestamp || 0;
        if (shiftCutoffMs && ts <= shiftCutoffMs) return false;
        if (o.codCashSettled && shiftCutoffMs) return false;
        return isSameCalendarDay(ts, now);
      })
      .sort(
        (a, b) =>
          (b.deliveredAt || b.createdTimestamp || 0) -
          (a.deliveredAt || a.createdTimestamp || 0)
      );
  }, [orders, shiftCutoffMs]);

  // Today's COD Cash Ledger (Only current open shift; zeroes cleanly after Day Close Batch)
  const codCashLedger = useMemo(() => {
    const todayCodCashDelivered = deliveredTodayOrders.filter(
      (o) =>
        o.paymentMethod === 'COD' &&
        o.deliveryPaymentCollectionMode !== 'UPI / QR'
    );
    const collectedToday = todayCodCashDelivered.reduce(
      (sum, o) => sum + getVerifiedOrderCollectibleTotal(o).collectibleAmount,
      0
    );
    const settledToday = todayCodCashDelivered
      .filter((o) => o.codCashSettled)
      .reduce(
        (sum, o) => sum + getVerifiedOrderCollectibleTotal(o).collectibleAmount,
        0
      );
    const upiTodayAmount = deliveredTodayOrders
      .filter(
        (o) =>
          o.paymentMethod === 'COD' &&
          o.deliveryPaymentCollectionMode === 'UPI / QR'
      )
      .reduce(
        (sum, o) => sum + getVerifiedOrderCollectibleTotal(o).collectibleAmount,
        0
      );
    const allUnsettledCod = orders.filter((o) => {
      if (
        o.status !== 'Delivered' ||
        o.paymentMethod !== 'COD' ||
        o.deliveryPaymentCollectionMode === 'UPI / QR' ||
        o.codCashSettled
      ) {
        return false;
      }
      const ts = o.deliveredAt || o.createdTimestamp || 0;
      if (shiftCutoffMs && ts <= shiftCutoffMs) return false;
      return true;
    });
    const unsettledInHand = allUnsettledCod.reduce(
      (sum, o) => sum + getVerifiedOrderCollectibleTotal(o).collectibleAmount,
      0
    );
    const activeCodToCollect = activeDeliveryOrders
      .filter((o) => o.paymentMethod === 'COD')
      .reduce(
        (sum, o) => sum + getVerifiedOrderCollectibleTotal(o).collectibleAmount,
        0
      );

    return {
      collectedToday,
      settledToday,
      upiTodayAmount,
      unsettledInHand,
      unsettledOrderCount: allUnsettledCod.length,
      activeCodToCollect,
      todayCodCount: todayCodCashDelivered.length,
    };
  }, [orders, deliveredTodayOrders, activeDeliveryOrders, shiftCutoffMs]);

  const handleCloseCurrentRiderShift = async () => {
    if (!onCloseRiderShift || shiftCloseBusy) return;
    const now = new Date();
    const nowMs = now.getTime();
    const nowLabel = now.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    const dateLabel = now.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
    const dateIso = now.toISOString().slice(0, 10);
    const shiftOrders = [
      ...deliveredTodayOrders,
      ...riderHistoryOrders.filter(
        (o) =>
          !o.codCashSettled &&
          (o.returnRequest?.status === 'Picked Up' ||
            (o.status !== 'Delivered' && Boolean(o.lastDeliveryAttemptReason))) &&
          (!shiftCutoffMs ||
            (o.riderArchivedAt || o.deliveredAt || o.createdTimestamp || 0) >
              shiftCutoffMs)
      ),
    ];
    const uniqueOrderIds = Array.from(new Set(shiftOrders.map((o) => o.orderId)));
    const batch: DailySettlementBatch = {
      id: `SET-${dateIso.replace(/-/g, '')}-${String(nowMs).slice(-4)}`,
      dateLabel,
      dateIso,
      riderId: activeRiderId || 'RIDER-MAIN',
      riderName: activeRiderName || 'ZivkoShop डिलीवरी पार्टनर',
      deliveredCount: deliveredTodayOrders.length,
      codCash: codCashLedger.unsettledInHand || codCashLedger.collectedToday,
      upiQr: codCashLedger.upiTodayAmount,
      returnsCount: pickedUpTodayOrders.length,
      orderIds: uniqueOrderIds,
      approvedAt: nowLabel,
      closedAtMs: nowMs,
      settledBy: activeRiderName || 'Rider Self-Close',
      alertSent: true,
    };

    setShiftCloseBusy(true);
    try {
      await onCloseRiderShift(batch);
      setShiftCloseConfirmOpen(false);
      showNotice(
        `✅ दिन का बैच (${batch.id}) स्थायी लॉक हुआ! आज का हिसाब 0 से नई शिफ़्ट के लिए तैयार है।`
      );
      speakField(
        'day-shift-closed',
        'आज की शिफ्ट का हिसाब बंद होकर एडमिन लेजर में सेव हो गया है।',
        true
      );
    } finally {
      setShiftCloseBusy(false);
    }
  };

  // Reverse Pickup Orders (Approved by Owner -> Pickup Scheduled, plus Picked Up today for confirmation)
  const scheduledReturnPickupOrders = useMemo(() => {
    return orders
      .filter((o) => o.returnRequest?.status === 'Pickup Scheduled')
      .sort(
        (a, b) =>
          (b.returnRequest?.requestedTimestamp || b.createdTimestamp || 0) -
          (a.returnRequest?.requestedTimestamp || a.createdTimestamp || 0)
      );
  }, [orders]);

  const pickedUpTodayOrders = useMemo(() => {
    const now = new Date();
    return orders
      .filter(
        (o) =>
          o.returnRequest?.status === 'Picked Up' &&
          isSameCalendarDay(
            o.returnRequest.pickedUpTimestamp || o.returnRequest.requestedTimestamp,
            now
          )
      )
      .sort(
        (a, b) =>
          (b.returnRequest?.pickedUpTimestamp || 0) -
          (a.returnRequest?.pickedUpTimestamp || 0)
      );
  }, [orders]);

  // Daily Earnings & Live Delivery Status Summary
  const dailyEarningsSummary = useMemo(() => {
    const deliveredCount = deliveredTodayOrders.length;
    const pickupCount = pickedUpTodayOrders.length;
    const perDeliveryFee = 40;
    const perPickupFee = 30;
    const deliveryEarnings = deliveredCount * perDeliveryFee;
    const pickupEarnings = pickupCount * perPickupFee;
    const totalEarnings = deliveryEarnings + pickupEarnings;

    let pendingPackCount = 0;
    let outForDeliveryCount = 0;
    let reachedDoorstepCount = 0;
    let attemptFailedCount = 0;

    for (const o of activeDeliveryOrders) {
      if (o.status === 'Out for Delivery') {
        if (o.reachedCustomerAt) {
          reachedDoorstepCount += 1;
        } else {
          outForDeliveryCount += 1;
        }
      } else {
        pendingPackCount += 1;
      }
      if ((o.deliveryAttemptFailedCount || 0) > 0) {
        attemptFailedCount += 1;
      }
    }

    const upiTodayCount = deliveredTodayOrders.filter(
      (o) =>
        o.paymentMethod === 'UPI' ||
        o.deliveryPaymentCollectionMode === 'UPI / QR' ||
        o.deliveryPaymentCollectionMode === 'Prepaid'
    ).length;

    return {
      deliveredCount,
      pickupCount,
      perDeliveryFee,
      perPickupFee,
      deliveryEarnings,
      pickupEarnings,
      totalEarnings,
      pendingPackCount,
      outForDeliveryCount,
      reachedDoorstepCount,
      attemptFailedCount,
      upiTodayCount,
    };
  }, [deliveredTodayOrders, pickedUpTodayOrders, activeDeliveryOrders]);

  const activeOrderIdsForCallKey = useMemo(
    () =>
      [...activeDeliveryOrders, ...scheduledReturnPickupOrders]
        .map((o) => o.orderId)
        .join(','),
    [activeDeliveryOrders, scheduledReturnPickupOrders]
  );

  // Listen for incoming Customer -> Delivery Boy In-App Voice Calls when unlocked
  useEffect(() => {
    installGlobalCallAudioUnlocker();
    if (!isUnlocked) {
      answeredIncomingCallRef.current = false;
      setIncomingCallAnswered(false);
      setIncomingCustomerCall(null);
      return;
    }
    void requestCallNotificationPermission();
    const orderIds = activeOrderIdsForCallKey
      ? activeOrderIdsForCallKey.split(',').filter(Boolean)
      : [];
    const unsub = subscribeToDeliveryIncomingCalls({
      riderId: activeRiderId,
      activeOrderIds: orderIds,
      onIncomingCall: (callDoc) => {
        if (!callDoc) {
          if (!answeredIncomingCallRef.current) {
            setIncomingCallAnswered(false);
            setIncomingCustomerCall(null);
          }
          return;
        }
        if (dismissedIncomingCallRef.current.has(callDoc.callSessionId)) {
          return;
        }
        if (answeredIncomingCallRef.current) {
          return;
        }
        setIncomingCustomerCall((prev) =>
          prev?.callSessionId === callDoc.callSessionId ? prev : callDoc
        );
      },
    });
    return () => unsub();
  }, [isUnlocked, activeRiderId, activeOrderIdsForCallKey]);

  const handleRiderAiMediaUpload = async (
    order: StoreOrder,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const rr = order.returnRequest;
    if (!rr) return;

    setRiderInspectErrorByOrder((prev) => ({ ...prev, [order.orderId]: '' }));
    setRiderInspectLoadingByOrder((prev) => ({ ...prev, [order.orderId]: true }));

    try {
      const prepared = await prepareRiderMediaForAiInspect(file);
      setRiderInspectPhotoByOrder((prev) => ({
        ...prev,
        [order.orderId]: prepared.primaryPhoto,
      }));

      const primaryItem = order.items[0];
      const orderedProductImage = primaryItem ? resolveItemPhoto(primaryItem) : '';
      const matchedCatalogProd = primaryItem
        ? productById.get(primaryItem.productId)
        : undefined;
      const productCategory =
        matchedCatalogProd?.primaryCategory ||
        matchedCatalogProd?.subCategory ||
        matchedCatalogProd?.categories?.[0] ||
        '';

      const response = await fetch('/api/gemini/live-return-inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.orderId,
          inspectorRole: 'rider',
          requestType: rr.requestType,
          reason: rr.reason,
          preferredSize: rr.preferredSize || '',
          productCategory: productCategory || undefined,
          orderedProductImage,
          productDetails: order.items.map((it) => ({
            title: it.title,
            quantity: it.quantity,
            price:
              Number(it.unitPrice) ||
              Math.round(
                (Number(it.lineTotal) || 0) / Math.max(1, it.quantity || 1)
              ),
            selectedSize: it.selectedSize,
            selectedColor: it.selectedColor,
            category:
              productById.get(it.productId)?.subCategory ||
              productById.get(it.productId)?.categories?.[0] ||
              it.brand,
          })),
          fullItemPhoto: prepared.primaryPhoto,
          videoKeyFrames: prepared.videoFrames.slice(0, 2),
        }),
      });

      const data = await response.json().catch(() => null);
      const insp = data?.data || data?.inspection;
      if (!response.ok || !data?.ok || !insp) {
        throw new Error(
          data?.error || 'स्मार्ट जाँच अभी उपलब्ध नहीं है। कृपया दोबारा कोशिश करें।'
        );
      }

      const report = {
        detectedCategoryHindi: insp.detectedCategoryHindi || '',
        productMatchStatus:
          insp.productMatchStatus === 'mismatched' ? 'mismatched' : 'matched',
        hasDefectOrDamage: Boolean(insp.hasDefectOrDamage),
        defectDetailsHindi:
          insp.defectDetailsHindi || insp.damageObservedHindi || '',
        aiVerdictOption:
          insp.aiVerdictOption === 'Reject' ||
          insp.aiVerdictOption === 'Size-Color Exchange' ||
          insp.aiVerdictOption === 'Exchange Only'
            ? insp.aiVerdictOption
            : 'Return Approve',
        conditionLabelHindi: insp.conditionLabelHindi || 'स्मार्ट जाँच पूर्ण',
        damageObservedHindi: insp.damageObservedHindi || '',
        confidenceScore: Number(insp.confidenceScore) || 80,
        tagAndPackagingVisible: Boolean(insp.tagAndPackagingVisible),
      } as const;

      setRiderInspectReportByOrder((prev) => ({
        ...prev,
        [order.orderId]: { ...report },
      }));

      if (report.productMatchStatus === 'mismatched') {
        speakField(
          `rider-mismatch-${order.orderId}`,
          'डिलीवरी गाइड चेतावनी! गलत सामान! यह ऑर्डर किया गया पीस नहीं है। कृपया सही सामान की लाइव फ़ोटो या वीडियो लें।',
          true
        );
      } else {
        const defectNote = report.hasDefectOrDamage
          ? `खराबी मिली: ${report.defectDetailsHindi}।`
          : 'सामान में कोई टूट-फूट या खराबी नहीं है।';
        speakField(
          `rider-match-${order.orderId}`,
          `डिलीवरी गाइड रिपोर्ट। सामान ऑर्डर से बिल्कुल सही मैच हुआ है। ${defectNote} स्मार्ट फैसला: ${report.aiVerdictOption}। अब नीचे 4 अंकों का पिकअप OTP डालकर पिकअप पूरा करें।`,
          true
        );
      }
    } catch (err) {
      setRiderInspectErrorByOrder((prev) => ({
        ...prev,
        [order.orderId]:
          err instanceof Error
            ? err.message
            : 'स्मार्ट सामान जाँच विफल रही। कृपया साफ फ़ोटो या वीडियो लें।',
      }));
    } finally {
      setRiderInspectLoadingByOrder((prev) => ({
        ...prev,
        [order.orderId]: false,
      }));
    }
  };

  const handleConfirmReversePickup = async (order: StoreOrder) => {
    const rr = order.returnRequest;
    if (!rr || rr.status !== 'Pickup Scheduled') return;

    const riderAiReport = riderInspectReportByOrder[order.orderId];
    if (riderAiReport?.productMatchStatus === 'mismatched') {
      setPickupOtpError(
        '❌ गलत सामान! यह ऑर्डर किया गया पीस नहीं है। कृपया सही सामान की फोटो अपलोड करें।'
      );
      return;
    }

    if (!pickupConditionChecked) {
      setPickupOtpError(
        'कृपया पहले सामान के असली टैग व हालत की जांच वाला बॉक्स टिक करें (Confirm item condition check first).'
      );
      return;
    }

    const entered = pickupOtpInput.replace(/\D/g, '').trim();
    if (
      !rr.pickupOtp ||
      entered.length !== 4 ||
      entered !== String(rr.pickupOtp).trim()
    ) {
      const failKey = `pmm_pickup_otp_fails_${order.orderId}`;
      const fails = Number(sessionStorage.getItem(failKey) || '0') + 1;
      sessionStorage.setItem(failKey, String(fails));
      if (fails >= 3) {
        void dispatchAiSecurityAlert(
          {
            role: 'delivery',
            userId: activeRiderId || undefined,
            name: activeRiderName || 'Delivery Partner',
            mobile: activeRiderMobile || order.customerMobile,
            reason: `रिटर्न पिकअप ${order.orderId} पर लगातार ${fails} बार गलत Pickup OTP दर्ज`,
            details: `Customer: ${order.customerName} (+91 ${order.customerMobile})`,
            severity: 'high',
            cooldownKey: `del_pickup_otp_${order.orderId}`,
          },
          storeSettings
        );
      }
      setPickupOtpError(
        'गलत पिकअप OTP! कृपया ग्राहक से उनका 4-अंकों का वापसी पिकअप OTP पूछकर सही डालें (Invalid 4-digit Pickup OTP).'
      );
      return;
    }
    sessionStorage.removeItem(`pmm_pickup_otp_fails_${order.orderId}`);

    setPickupOtpError('');
    setUpdatingOrderId(order.orderId);
    const nowTs = Date.now();
    const nowLabel = new Date(nowTs).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const resolvedRiderId =
      activeRiderId || rr.assignedDeliveryBoyId || order.assignedDeliveryBoyId;
    const resolvedRiderName =
      activeRiderName ||
      rr.assignedDeliveryBoyName ||
      order.assignedDeliveryBoyName;

    const nextReturnRequest: OrderReturnRequest = {
      ...rr,
      status: 'Picked Up',
      deliveryStatus: 'Picked Up',
      assignedDeliveryBoyId: resolvedRiderId || undefined,
      assignedDeliveryBoyName: resolvedRiderName || undefined,
      pickupOtpVerified: true,
      pickupOtpVerifiedAt: nowLabel,
      pickedUpAt: nowLabel,
      pickedUpTimestamp: nowTs,
      pickedUpByRiderId: activeRiderId || undefined,
      pickedUpByRiderName: activeRiderName || undefined,
      pickedUpByRiderMobile: activeRiderMobile || undefined,
    };

    const note = `📦 वापसी सामान पिकअप हो गया (${nowLabel})${
      activeRiderName ? ` · 🛵 ${activeRiderName}` : ''
    } · 🔐 Pickup OTP सत्यापित`;

    const ok = await saveOrderReturnRequestInCloud(
      order.orderId,
      nextReturnRequest,
      nowLabel,
      note
    );
    const archivedBy = activeRiderId || activeRiderName || 'rider';
    void updateOrderStatusInCloud(order.orderId, order.status, nowLabel, {
      deliveryStatus: 'Picked Up',
      riderArchived: true,
      riderArchivedAt: nowTs,
      riderArchivedReason: 'Return Picked Up',
      riderArchivedBy: archivedBy,
      ...(resolvedRiderId ? { assignedDeliveryBoyId: resolvedRiderId } : {}),
      ...(resolvedRiderName
        ? { assignedDeliveryBoyName: resolvedRiderName }
        : {}),
    });

    const updatedOrder: StoreOrder = {
      ...order,
      deliveryStatus: 'Picked Up',
      riderArchived: true,
      riderArchivedAt: nowTs,
      riderArchivedReason: 'Return Picked Up',
      riderArchivedBy: archivedBy,
      assignedDeliveryBoyId: resolvedRiderId || order.assignedDeliveryBoyId,
      assignedDeliveryBoyName:
        resolvedRiderName || order.assignedDeliveryBoyName,
      returnRequest: nextReturnRequest,
      trackingLocationNote: note,
      updatedAt: nowLabel,
    };
    onOrderLocalSync?.(updatedOrder);

    setUpdatingOrderId(null);
    setActivePickupOrderId(null);
    setPickupConditionChecked(false);
    setPickupOtpInput('');
    setPickupOtpError('');

    unlockOrderAudio();
    playOrderDeliveredFeedback();
    showNotice(
      ok
        ? `📦 ${order.orderId} सामान ले लिया गया (Picked Up)! ओनर को लाइव अपडेट मिल गया है।`
        : `📦 ${order.orderId} Picked Up लोकल सेव हो गया (नेटवर्क कमजोर है)।`
    );
  };

  const isAssignedToMe = (assignedId?: string, assignedName?: string) => {
    if (activeRiderId && assignedId && assignedId === activeRiderId) {
      return true;
    }
    if (
      activeRiderName &&
      assignedName &&
      assignedName.trim().toLowerCase() === activeRiderName.trim().toLowerCase()
    ) {
      return true;
    }
    return false;
  };

  const handleConfirmOrderAssignment = async (order: StoreOrder) => {
    setUpdatingOrderId(order.orderId);
    try {
      const nowLabel = new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const resolvedId =
        activeRiderId || order.assignedDeliveryBoyId || order.assignedRiderId;
      const resolvedName =
        activeRiderName ||
        order.assignedDeliveryBoyName ||
        order.assignedRiderName ||
        'ZivkoShop डिलीवरी पार्टनर';
      const note = `✅ डिलीवरी बॉय ${resolvedName} ने ऑर्डर स्वीकार किया (${nowLabel})`;

      await updateOrderStatusInCloud(order.orderId, order.status, nowLabel, {
        assignedRiderId: resolvedId || undefined,
        assignedRiderName: resolvedName,
        assignedDeliveryBoyId: resolvedId || undefined,
        assignedDeliveryBoyName: resolvedName,
        deliveryStatus: 'Confirmed',
        deliveryConfirmedAt: nowLabel,
        deliveryTransferNote: '',
        trackingLocationNote: note,
      });

      onOrderLocalSync?.({
        ...order,
        assignedRiderId: resolvedId || order.assignedRiderId,
        assignedRiderName: resolvedName,
        assignedDeliveryBoyId: resolvedId || order.assignedDeliveryBoyId,
        assignedDeliveryBoyName: resolvedName,
        deliveryStatus: 'Confirmed',
        deliveryConfirmedAt: nowLabel,
        deliveryTransferNote: undefined,
        trackingLocationNote: note,
        updatedAt: nowLabel,
      });

      showNotice(
        `✅ ऑर्डर ${order.orderId} स्वीकार हो गया (Confirmed)! एडमिन व सेलर को अपडेट भेज दिया गया है।`
      );
      speakField(
        `confirm-ord-${order.orderId}`,
        `ऑर्डर ${order.orderId} स्वीकार हो गया है।`,
        true
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleTransferOrderAssignment = async (order: StoreOrder) => {
    const key = `order:${order.orderId}`;
    const targetId = transferTargetRiderId[key] || '';
    const targetBoy = availableRiders.find((r) => r.id === targetId && r.active);
    const customReason = (transferReasonDraft[key] || '').trim();
    const fromName =
      activeRiderName ||
      order.assignedDeliveryBoyName ||
      order.assignedRiderName ||
      'Delivery Boy';
    const nowLabel = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    setUpdatingOrderId(order.orderId);
    try {
      if (targetBoy) {
        const note = `🔁 ${fromName} ने ऑर्डर ${targetBoy.name} को ट्रांसफर किया${customReason ? ` (${customReason})` : ''} · ${nowLabel}`;
        await updateOrderStatusInCloud(order.orderId, order.status, nowLabel, {
          assignedRiderId: targetBoy.id,
          assignedRiderName: targetBoy.name,
          assignedDeliveryBoyId: targetBoy.id,
          assignedDeliveryBoyName: targetBoy.name,
          deliveryStatus: 'Assigned',
          deliveryTransferNote: note,
          trackingLocationNote: note,
        });
        onOrderLocalSync?.({
          ...order,
          assignedRiderId: targetBoy.id,
          assignedRiderName: targetBoy.name,
          assignedDeliveryBoyId: targetBoy.id,
          assignedDeliveryBoyName: targetBoy.name,
          deliveryStatus: 'Assigned',
          deliveryTransferNote: note,
          trackingLocationNote: note,
          updatedAt: nowLabel,
        });
        onNotifyTransferRequest?.({
          orderId: order.orderId,
          fromRiderName: fromName,
          toRiderName: targetBoy.name,
          isReturnPickup: false,
          reasonNote: note,
        });
        showNotice(
          `🔁 ${order.orderId} सफलतापूर्वक "${targetBoy.name}" को ट्रांसफर हो गया!`
        );
      } else {
        const note =
          customReason ||
          `${fromName} ने इस ऑर्डर को दूसरे डिलीवरी बॉय को देने का अनुरोध भेजा (${nowLabel})`;
        await updateOrderStatusInCloud(order.orderId, order.status, nowLabel, {
          deliveryStatus: 'Transfer Requested',
          deliveryTransferNote: note,
          trackingLocationNote: `🔁 ट्रांसफर अनुरोध: ${note}`,
        });
        onOrderLocalSync?.({
          ...order,
          deliveryStatus: 'Transfer Requested',
          deliveryTransferNote: note,
          trackingLocationNote: `🔁 ट्रांसफर अनुरोध: ${note}`,
          updatedAt: nowLabel,
        });
        onNotifyTransferRequest?.({
          orderId: order.orderId,
          fromRiderName: fromName,
          isReturnPickup: false,
          reasonNote: note,
        });
        showNotice(
          `🔁 एडमिन को "${order.orderId}" ट्रांसफर करने की सूचना भेज दी गई है!`
        );
      }
      setTransferOpenKey(null);
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleConfirmReturnPickupAssignment = async (order: StoreOrder) => {
    const rr = order.returnRequest;
    if (!rr) return;
    setUpdatingOrderId(order.orderId);
    try {
      const nowLabel = new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const resolvedId =
        activeRiderId || rr.pickupRiderId || rr.assignedDeliveryBoyId;
      const resolvedName =
        activeRiderName ||
        rr.pickupRiderName ||
        rr.assignedDeliveryBoyName ||
        'ZivkoShop डिलीवरी पार्टनर';
      const origDeliveryRiderId =
        rr.deliveryRiderId ||
        order.deliveredByRiderId ||
        order.assignedRiderId;
      const origDeliveryRiderName =
        rr.deliveryRiderName ||
        order.deliveredByRiderName ||
        order.assignedRiderName;

      const nextReturn: OrderReturnRequest = {
        ...rr,
        deliveryRiderId: origDeliveryRiderId || undefined,
        deliveryRiderName: origDeliveryRiderName || undefined,
        pickupRiderId: resolvedId || undefined,
        pickupRiderName: resolvedName,
        assignedDeliveryBoyId: resolvedId || undefined,
        assignedDeliveryBoyName: resolvedName,
        dropDestination: rr.dropDestination || getReturnDropDestination(order),
        cashInstruction: getStandardReturnCashInstruction(rr),
        defectClaimLogged:
          typeof rr.defectClaimLogged === 'boolean'
            ? rr.defectClaimLogged
            : isDefectClaimReason(rr.reason, rr.subReason),
        deliveryStatus: 'Confirmed',
        deliveryConfirmedAt: nowLabel,
        deliveryTransferNote: undefined,
      };
      const note = `✅ डिलीवरी बॉय ${resolvedName} ने वापसी पिकअप स्वीकार किया (${nowLabel})`;

      await saveOrderReturnRequestInCloud(order.orderId, nextReturn, nowLabel, note);

      // Keep original delivery rider attribution (Rider A) untouched on the order!
      onOrderLocalSync?.({
        ...order,
        returnRequest: nextReturn,
        trackingLocationNote: note,
        updatedAt: nowLabel,
      });

      showNotice(
        `✅ वापसी पिकअप ${order.orderId} स्वीकार हो गया (Confirmed)!`
      );
      speakField(
        `confirm-ret-${order.orderId}`,
        `वापसी पिकअप ${order.orderId} स्वीकार कर लिया गया है।`,
        true
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleTransferReturnPickupAssignment = async (
    order: StoreOrder,
    options?: { autoReroute?: boolean }
  ) => {
    const rr = order.returnRequest;
    if (!rr) return;
    const key = `return:${order.orderId}`;
    const targetId = transferTargetRiderId[key] || '';
    const origDeliveryRiderId =
      rr.deliveryRiderId ||
      order.deliveredByRiderId ||
      order.assignedRiderId;
    const origDeliveryRiderName =
      rr.deliveryRiderName ||
      order.deliveredByRiderName ||
      order.assignedRiderName;
    const fromId =
      activeRiderId || rr.pickupRiderId || rr.assignedDeliveryBoyId || '';
    const fromName =
      activeRiderName ||
      rr.pickupRiderName ||
      rr.assignedDeliveryBoyName ||
      order.assignedDeliveryBoyName ||
      'Delivery Boy';
    const customReason = (transferReasonDraft[key] || '').trim();
    const nowLabel = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    let targetBoy = targetId
      ? availableRiders.find((r) => r.id === targetId && r.active) || null
      : null;
    let routeNote = '';

    if (!targetBoy && options?.autoReroute) {
      const dispatchRes = selectBestEligibleRider({
        kind: 'return',
        order,
        riders: availableRiders,
        profiles: storeSettings.riderDispatchProfiles,
        orders,
        excludeRiderIds: fromId ? [fromId] : [],
        originalDeliveryRiderId: origDeliveryRiderId,
      });
      if (dispatchRes.rider) {
        targetBoy =
          availableRiders.find((r) => r.id === dispatchRes.rider!.id) || null;
        routeNote = dispatchRes.reasonHindi;
      }
    }

    const dropDestination =
      rr.dropDestination || getReturnDropDestination(order);
    const cashInstruction = getStandardReturnCashInstruction(rr);
    const defectClaimLogged =
      typeof rr.defectClaimLogged === 'boolean'
        ? rr.defectClaimLogged
        : isDefectClaimReason(rr.reason, rr.subReason);

    setUpdatingOrderId(order.orderId);
    try {
      if (targetBoy) {
        const note = `🔁 ${fromName} → ${targetBoy.name} (वापसी पिकअप ट्रांसफर)${customReason ? ` · ${customReason}` : routeNote ? ` · ${routeNote}` : ''} · ${nowLabel}`;
        const nextTransferHistory = [
          ...(rr.transferHistory || []),
          {
            fromRiderId: fromId || undefined,
            fromRiderName: fromName,
            toRiderId: targetBoy.id,
            toRiderName: targetBoy.name,
            reason: customReason || routeNote || 'Rider Transfer / Decline',
            at: nowLabel,
          },
        ];
        const nextReturn: OrderReturnRequest = {
          ...rr,
          deliveryRiderId: origDeliveryRiderId || undefined,
          deliveryRiderName: origDeliveryRiderName || undefined,
          pickupRiderId: targetBoy.id,
          pickupRiderName: targetBoy.name,
          assignedDeliveryBoyId: targetBoy.id,
          assignedDeliveryBoyName: targetBoy.name,
          dropDestination,
          cashInstruction,
          defectClaimLogged,
          transferHistory: nextTransferHistory,
          deliveryStatus: 'Assigned',
          deliveryTransferNote: note,
        };
        await saveOrderReturnRequestInCloud(
          order.orderId,
          nextReturn,
          nowLabel,
          note
        );
        // Preserve original delivery rider attribution (Rider A) on parent order!
        onOrderLocalSync?.({
          ...order,
          returnRequest: nextReturn,
          trackingLocationNote: note,
          updatedAt: nowLabel,
        });
        onNotifyTransferRequest?.({
          orderId: order.orderId,
          fromRiderName: fromName,
          toRiderName: targetBoy.name,
          isReturnPickup: true,
          reasonNote: note,
        });
        showNotice(
          `🔁 ${order.orderId} वापसी पिकअप "${targetBoy.name}" को ट्रांसफर हो गया — आपकी सूची से हट गया!`
        );
      } else {
        const note =
          customReason ||
          `${fromName} ने इस वापसी पिकअप को दूसरे राइडर को देने का अनुरोध भेजा (${nowLabel})`;
        const nextReturn: OrderReturnRequest = {
          ...rr,
          deliveryRiderId: origDeliveryRiderId || undefined,
          deliveryRiderName: origDeliveryRiderName || undefined,
          pickupRiderId: undefined,
          pickupRiderName: undefined,
          assignedDeliveryBoyId: undefined,
          assignedDeliveryBoyName: undefined,
          dropDestination,
          cashInstruction,
          defectClaimLogged,
          transferHistory: [
            ...(rr.transferHistory || []),
            {
              fromRiderId: fromId || undefined,
              fromRiderName: fromName,
              toRiderId: 'ADMIN_QUEUE',
              toRiderName: 'एडमिन फ़ॉलबैक कतार',
              reason: note,
              at: nowLabel,
            },
          ],
          deliveryStatus: 'Transfer Requested',
          deliveryTransferNote: note,
        };
        await saveOrderReturnRequestInCloud(
          order.orderId,
          nextReturn,
          nowLabel,
          `🔁 पिकअप ट्रांसफर अनुरोध: ${note}`
        );
        onOrderLocalSync?.({
          ...order,
          returnRequest: nextReturn,
          trackingLocationNote: `🔁 पिकअप ट्रांसफर अनुरोध: ${note}`,
          updatedAt: nowLabel,
        });
        onNotifyTransferRequest?.({
          orderId: order.orderId,
          fromRiderName: fromName,
          isReturnPickup: true,
          reasonNote: note,
        });
        showNotice(
          `🔁 कोई अन्य राइडर अभी उपलब्ध नहीं — "${order.orderId}" को एडमिन फ़ॉलबैक कतार में भेजा गया!`
        );
      }
      setTransferOpenKey(null);
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const myAssignedDeliveryOrdersCount = useMemo(
    () =>
      activeDeliveryOrders.filter((o) =>
        isAssignedToMe(
          o.assignedDeliveryBoyId || o.assignedRiderId,
          o.assignedDeliveryBoyName || o.assignedRiderName
        )
      ).length,
    [activeDeliveryOrders, activeRiderId, activeRiderName]
  );

  const myAssignedPickupsCount = useMemo(
    () =>
      scheduledReturnPickupOrders.filter((o) => {
        const rr = o.returnRequest;
        const pickupId = rr?.pickupRiderId || rr?.assignedDeliveryBoyId;
        const pickupName = rr?.pickupRiderName || rr?.assignedDeliveryBoyName;
        if (pickupId || pickupName) {
          return isAssignedToMe(pickupId, pickupName);
        }
        return false;
      }).length,
    [scheduledReturnPickupOrders, activeRiderId, activeRiderName]
  );

  const visibleActiveDeliveryOrders = useMemo(() => {
    const base =
      assignmentScopeFilter === 'mine'
        ? activeDeliveryOrders.filter((o) =>
            isAssignedToMe(
              o.assignedDeliveryBoyId || o.assignedRiderId,
              o.assignedDeliveryBoyName || o.assignedRiderName
            )
          )
        : activeDeliveryOrders;
    return [...base].sort((a, b) => {
      const aMine = isAssignedToMe(
        a.assignedDeliveryBoyId || a.assignedRiderId,
        a.assignedDeliveryBoyName || a.assignedRiderName
      )
        ? 0
        : 1;
      const bMine = isAssignedToMe(
        b.assignedDeliveryBoyId || b.assignedRiderId,
        b.assignedDeliveryBoyName || b.assignedRiderName
      )
        ? 0
        : 1;
      return aMine - bMine;
    });
  }, [
    activeDeliveryOrders,
    assignmentScopeFilter,
    activeRiderId,
    activeRiderName,
  ]);

  const visibleReturnPickupOrders = useMemo(() => {
    const base = scheduledReturnPickupOrders.filter((o) => {
      const rr = o.returnRequest;
      const pickupId = rr?.pickupRiderId || rr?.assignedDeliveryBoyId;
      const pickupName = rr?.pickupRiderName || rr?.assignedDeliveryBoyName;
      const hasExplicitPickupOwner = Boolean(pickupId || pickupName);
      // If a pickup has already been assigned/transferred to another rider, hide it immediately from this rider!
      if (hasExplicitPickupOwner && activeRiderId) {
        const assignedToMe = isAssignedToMe(pickupId, pickupName);
        if (!assignedToMe) return false;
      }
      if (assignmentScopeFilter === 'mine') {
        return hasExplicitPickupOwner
          ? isAssignedToMe(pickupId, pickupName)
          : false;
      }
      return true;
    });
    return [...base].sort((a, b) => {
      const aId =
        a.returnRequest?.pickupRiderId ||
        a.returnRequest?.assignedDeliveryBoyId;
      const aName =
        a.returnRequest?.pickupRiderName ||
        a.returnRequest?.assignedDeliveryBoyName;
      const bId =
        b.returnRequest?.pickupRiderId ||
        b.returnRequest?.assignedDeliveryBoyId;
      const bName =
        b.returnRequest?.pickupRiderName ||
        b.returnRequest?.assignedDeliveryBoyName;
      const aMine = isAssignedToMe(aId, aName) ? 0 : 1;
      const bMine = isAssignedToMe(bId, bName) ? 0 : 1;
      return aMine - bMine;
    });
  }, [
    scheduledReturnPickupOrders,
    assignmentScopeFilter,
    activeRiderId,
    activeRiderName,
  ]);

  const displayedOrders =
    viewFilter === 'active'
      ? visibleActiveDeliveryOrders
      : riderHistoryOrders;

  const shopName = storeSettings.shopName?.trim() || 'ZivkoShop';

  const clearPendingPinTimer = () => {
    if (pinSubmitTimerRef.current !== null) {
      window.clearTimeout(pinSubmitTimerRef.current);
      pinSubmitTimerRef.current = null;
    }
  };

  const handleVerifyPin = async (rawCandidate: string) => {
    clearPendingPinTimer();
    if (verifyingPin) return;
    const candidate = rawCandidate.replace(/\D/g, '').slice(0, 6);
    if (candidate.length < 4 || candidate.length > 6) {
      setPinError('कृपया सही 4 से 6 अंकों का अपना व्यक्तिगत Rider PIN दर्ज करें।');
      return;
    }

    const cleanIdentifier = riderIdentifierInput.trim().slice(0, 48);
    const useRiderId = cleanIdentifier ? '' : selectedRiderId;

    setVerifyingPin(true);
    setPinError('');
    setRevocationNotice('');
    try {
      const result = await verifyPinOnServer('delivery', candidate, {
        riderId: useRiderId || undefined,
        riderIdentifier: cleanIdentifier || undefined,
      });
      if (result.ok) {
        sessionStorage.removeItem(
          `pmm_del_pin_fails_${useRiderId || cleanIdentifier || 'rider'}`
        );
        unlockedRiderIdRef.current = result.riderId || useRiderId || null;
        unlockedPinVersionRef.current = result.pinVersion ?? 1;
        setActiveRiderId(result.riderId || useRiderId || '');
        setActiveRiderName(
          result.riderName || selectedRiderObj?.name || cleanIdentifier || 'Rider'
        );
        setActiveRiderMobile(result.riderMobile || '');
        try {
          if (result.riderId) {
            window.localStorage.setItem(
              'pmm_delivery_selected_rider_id',
              result.riderId
            );
          }
          if (result.riderName) {
            window.localStorage.setItem(
              'pmm_delivery_rider_name',
              result.riderName
            );
          }
        } catch {
          // Ignore storage errors
        }
        pinInputRef.current = '';
        setIsUnlocked(true);
        setPinError('');
        setPinInput('');
        void requestCallNotificationPermission();
      } else {
        if (!result.riderBlocked) {
          const riderKey = useRiderId || cleanIdentifier || 'rider';
          const failKey = `pmm_del_pin_fails_${riderKey}`;
          const fails = Number(sessionStorage.getItem(failKey) || '0') + 1;
          sessionStorage.setItem(failKey, String(fails));
          if (fails >= 3) {
            void dispatchAiSecurityAlert(
              {
                role: 'delivery',
                userId: selectedRiderObj?.id || useRiderId || undefined,
                name:
                  selectedRiderObj?.name ||
                  cleanIdentifier ||
                  'Unknown Rider Attempt',
                mobile: cleanIdentifier || selectedRiderObj?.mobileMasked || 'Rider PIN Attempt',
                reason: `डिलीवरी ऐप में लगातार ${fails} बार गलत Rider PIN प्रयास`,
                details: result.error || 'Multiple wrong Rider PIN attempts',
                severity: 'high',
                cooldownKey: `del_pin_fail_${riderKey}`,
              },
              storeSettings
            );
          }
        }
        pinInputRef.current = '';
        setPinError(
          result.error ||
            'गलत Rider PIN! कृपया अपना सही व्यक्तिगत PIN दर्ज करें।'
        );
        setPinInput('');
      }
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleDigitPress = (digit: string) => {
    if (verifyingPin) return;
    const cleanDigit = digit.replace(/\D/g, '').slice(0, 1);
    if (!cleanDigit) return;
    if (pinInputRef.current.length >= 6) return;
    clearPendingPinTimer();
    const next = `${pinInputRef.current}${cleanDigit}`.slice(0, 6);
    pinInputRef.current = next;
    setPinInput(next);
    setPinError('');
    if (next.length === expectedPinLength) {
      pinSubmitTimerRef.current = window.setTimeout(() => {
        pinSubmitTimerRef.current = null;
        void handleVerifyPin(next);
      }, 110);
    }
  };

  const handleClearPin = () => {
    clearPendingPinTimer();
    pinInputRef.current = '';
    setPinInput('');
    setPinError('');
  };

  const handleBackspacePin = () => {
    clearPendingPinTimer();
    const next = pinInputRef.current.slice(0, -1);
    pinInputRef.current = next;
    setPinInput(next);
    setPinError('');
  };

  const handleKeyboardPinChange = (rawValue: string) => {
    clearPendingPinTimer();
    const cleaned = rawValue.replace(/\D/g, '').slice(0, 6);
    pinInputRef.current = cleaned;
    setPinInput(cleaned);
    setPinError('');
    if (cleaned.length === expectedPinLength && !verifyingPin) {
      pinSubmitTimerRef.current = window.setTimeout(() => {
        pinSubmitTimerRef.current = null;
        void handleVerifyPin(cleaned);
      }, 110);
    }
  };

  const handleCopyShortcut = async () => {
    const url = buildDeliveryAppShortcutUrl();
    await copyTextSafely(url);
    setCopiedAppLink(true);
    showNotice(
      '📲 Delivery Boy App लिंक कॉपी हो गया! फ़ोन Home Screen पर सेव कर सकते हैं।'
    );
    window.setTimeout(() => setCopiedAppLink(false), 2600);
  };

  // --- NEW DELIVERY PARTNER SELF-REGISTRATION + LIVE AI CAMERA KYC ---
  if (!isUnlocked && showKycRegistration) {
    return (
      <DeliveryKycRegistration
        storeSettings={storeSettings}
        onBackToLogin={() => {
          setShowKycRegistration(false);
          void fetchServerAuthStatus().then(setAuthStatus);
        }}
        onSubmitted={(app) => {
          onDeliveryKycSubmitted?.(app);
        }}
        onAutoActivated={(activated) => {
          unlockedRiderIdRef.current = activated.id;
          unlockedPinVersionRef.current = activated.pinVersion;
          setActiveRiderId(activated.id);
          setActiveRiderName(activated.name);
          setActiveRiderMobile(activated.mobile);
          setSelectedRiderId(activated.id);
          setRiderIdentifierInput('');
          try {
            window.localStorage.setItem(
              'pmm_delivery_selected_rider_id',
              activated.id
            );
            window.localStorage.setItem(
              'pmm_delivery_rider_name',
              activated.name
            );
          } catch {
            // Ignore storage errors
          }
          setShowKycRegistration(false);
          setIsUnlocked(true);
          void fetchServerAuthStatus().then(setAuthStatus);
          onDeliveryAutoActivated?.(activated);
          showNotice(
            `🤖✅ स्मार्ट सत्यापित! ${activated.name}, आपका डिलीवरी डैशबोर्ड तुरंत चालू हो गया है।`
          );
        }}
      />
    );
  }

  // --- PIN LOCK SCREEN ---
  if (!isUnlocked) {
    return (
      <div className="min-h-screen w-full bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#1D4ED8] text-white flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-3xl bg-white/10 backdrop-blur-md border border-white/20 p-5 sm:p-6 shadow-2xl space-y-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={onExitDeliveryApp}
              className="pointer-events-auto relative z-30 min-h-[38px] px-3 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Store</span>
            </button>
            <div className="flex items-center gap-1.5">
              <HindiVoiceToggleButton tone="dark" compact />
              <span className="px-2.5 py-1 rounded-full bg-emerald-400/20 border border-emerald-300/40 text-emerald-200 text-[10px] font-extrabold uppercase tracking-wider">
                ZivkoShop Delivery
              </span>
            </div>
          </div>

          <div className="text-center space-y-1.5">
            <div className="w-14 h-14 rounded-2xl bg-[#FFE500] text-[#0F172A] flex items-center justify-center mx-auto shadow-lg">
              <Truck className="w-7 h-7" />
            </div>
            <h1 className="font-display font-extrabold text-xl">{shopName}</h1>
            <p className="text-xs text-blue-100">
              अपना नाम चुनें / मोबाइल डालें और व्यक्तिगत 4–6 अंकों का PIN दर्ज करें
            </p>
          </div>

          {revocationNotice && (
            <div className="rounded-xl bg-amber-500/25 border border-amber-300/60 px-3.5 py-2.5 text-center text-xs font-extrabold text-amber-100">
              {revocationNotice}
            </div>
          )}

          {authChecking ? (
            <div className="py-8 text-center text-xs font-bold text-blue-100">
              Checking server authentication status...
            </div>
          ) : (
            <>
              {/* Select Registered Rider or Enter Name / Mobile */}
              <div className="space-y-2">
                {availableRiders.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label
                        htmlFor="pmm-rider-select"
                        className="block text-[11px] font-bold text-blue-100"
                      >
                        1. अपना नाम चुनें (Select Your Rider Account)
                      </label>
                      <FieldVoiceButton
                        fieldKey="delivery-login-select"
                        tone="dark"
                        text="यहाँ सूची से अपना नाम चुनें या नाम व मोबाइल खुद लिखें।"
                      />
                    </div>
                    <select
                      id="pmm-rider-select"
                      value={selectedRiderId}
                      onFocus={() =>
                        speakField(
                          'delivery-login-select',
                          'अपना डिलीवरी पार्टनर नाम चुनें।'
                        )
                      }
                      onChange={(e) => {
                        setSelectedRiderId(e.target.value);
                        setRiderIdentifierInput('');
                        setPinError('');
                        setPinInput('');
                        pinInputRef.current = '';
                      }}
                      className="w-full h-10 px-3 rounded-xl bg-[#0F172A]/70 border border-white/30 text-xs font-extrabold text-white focus:outline-none focus:ring-2 focus:ring-[#FFE500]"
                    >
                      {availableRiders.map((r) => (
                        <option
                          key={r.id}
                          value={r.id}
                          className="bg-[#0F172A] text-white"
                        >
                          {r.active ? '🟢 ' : '🔴 [Blocked] '}
                          {r.name}
                          {r.mobileMasked ? ` (${r.mobileMasked})` : ''}
                        </option>
                      ))}
                      <option value="" className="bg-[#0F172A] text-white">
                        ✏️ नाम या मोबाइल खुद लिखें (Type Name / Mobile)
                      </option>
                    </select>
                  </div>
                )}

                {(!selectedRiderId || availableRiders.length === 0) && (
                  <div>
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <label
                        htmlFor="pmm-delivery-rider-identifier"
                        className="block text-[11px] font-bold text-blue-100"
                      >
                        नाम या मोबाइल नंबर दर्ज करें (Rider Name or Mobile)
                      </label>
                      <FieldVoiceButton
                        fieldKey="delivery-login-identifier"
                        tone="dark"
                        text="यहाँ अपना नाम या 10 अंकों का मोबाइल नंबर लिखें।"
                      />
                    </div>
                    <input
                      id="pmm-delivery-rider-identifier"
                      type="text"
                      maxLength={48}
                      value={riderIdentifierInput}
                      onFocus={() =>
                        speakField(
                          'delivery-login-identifier',
                          'यहाँ अपना रजिस्टर्ड नाम या मोबाइल नंबर लिखें।'
                        )
                      }
                      onChange={(e) => {
                        setRiderIdentifierInput(e.target.value);
                        setPinError('');
                      }}
                      placeholder="जैसे: Rahul या 9876543210"
                      className="w-full h-10 px-3 rounded-xl bg-white/15 border border-white/25 text-xs font-bold text-white placeholder:text-white/55 focus:outline-none focus:ring-2 focus:ring-[#FFE500]"
                    />
                  </div>
                )}

                {selectedRiderObj && !selectedRiderObj.active && (
                  <p className="text-center text-xs font-extrabold text-rose-100 bg-red-600/40 border border-red-300/60 rounded-xl px-3 py-2">
                    🔴 {selectedRiderObj.name} का अकाउंट अभी ओनर द्वारा बंद (Blocked) है।
                  </p>
                )}
              </div>

              {/* Dynamic 4-to-6 Dot PIN Indicator */}
              <div className="flex items-center justify-center gap-3 py-0.5">
                {Array.from({ length: expectedPinLength }).map((_, i) => (
                  <span
                    key={i}
                    className={`w-4 h-4 rounded-full border-2 transition-all ${
                      i < pinInput.length
                        ? 'bg-[#FFE500] border-[#FFE500] scale-110'
                        : 'bg-white/15 border-white/40'
                    }`}
                  />
                ))}
              </div>

              {pinError && (
                <p className="text-center text-xs font-bold text-rose-100 bg-rose-500/35 border border-rose-300/50 rounded-xl px-3 py-2">
                  {pinError}
                </p>
              )}

              {/* Numeric Keypad */}
              <div className="grid grid-cols-3 gap-2.5 select-none">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
                  <button
                    key={d}
                    type="button"
                    disabled={verifyingPin}
                    onClick={() => handleDigitPress(d)}
                    className="pointer-events-auto relative z-30 min-h-[50px] rounded-2xl bg-white/15 hover:bg-white/25 active:bg-[#FFE500] active:text-[#0F172A] active:scale-95 font-display font-extrabold text-xl border border-white/15 transition cursor-pointer touch-manipulation select-none"
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleClearPin}
                  className="pointer-events-auto relative z-30 min-h-[50px] rounded-2xl bg-white/10 hover:bg-white/20 active:bg-white/30 text-xs font-extrabold text-blue-100 border border-white/15 cursor-pointer touch-manipulation select-none"
                >
                  Clear
                </button>
                <button
                  type="button"
                  disabled={verifyingPin}
                  onClick={() => handleDigitPress('0')}
                  className="pointer-events-auto relative z-30 min-h-[50px] rounded-2xl bg-white/15 hover:bg-white/25 active:bg-[#FFE500] active:text-[#0F172A] active:scale-95 font-display font-extrabold text-xl border border-white/15 transition cursor-pointer touch-manipulation select-none"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={handleBackspacePin}
                  aria-label="Backspace"
                  className="pointer-events-auto relative z-30 min-h-[50px] rounded-2xl bg-white/10 hover:bg-white/20 active:bg-white/30 border border-white/15 flex items-center justify-center cursor-pointer touch-manipulation select-none"
                >
                  <Delete className="w-5 h-5" />
                </button>
              </div>

              {/* Direct Keyboard Input + Submit */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleVerifyPin(pinInputRef.current || pinInput);
                }}
                className="flex gap-2"
              >
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={pinInput}
                  onFocus={() =>
                    speakField(
                      'delivery-login-pin',
                      'यहाँ अपना 4 से 6 अंकों का व्यक्तिगत डिलीवरी पिन लिखें या ऊपर के नंबर बटन दबाएं।'
                    )
                  }
                  onChange={(e) => handleKeyboardPinChange(e.target.value)}
                  placeholder="व्यक्तिगत 4–6 अंकों का PIN"
                  aria-label="Enter 4 to 6 digit Personal Rider PIN"
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-white/10 border border-white/25 text-center text-sm font-bold tracking-[0.25em] text-white placeholder:text-white/50 placeholder:tracking-normal focus:outline-none focus:ring-2 focus:ring-[#FFE500]"
                />
                <button
                  type="submit"
                  disabled={verifyingPin || pinInput.length < 4}
                  className="pointer-events-auto relative z-30 min-h-[44px] px-4 rounded-xl bg-[#FFE500] active:bg-amber-300 disabled:opacity-60 text-[#0F172A] font-extrabold text-xs cursor-pointer touch-manipulation"
                >
                  {verifyingPin ? '...' : 'लॉगिन'}
                </button>
              </form>

              {/* Prominent New Delivery Partner Self-Registration + Live लाइव कैमरा KYC CTA */}
              <div className="pt-2 border-t border-white/15 space-y-2">
                <button
                  type="button"
                  onFocus={() =>
                    speakField(
                      'delivery-login-new-kyc',
                      'नया डिलीवरी पार्टनर जुड़ने के लिए यह बटन दबाएं। इसमें कोई आधार या लाइसेंस नहीं लगता।'
                    )
                  }
                  onClick={() => setShowKycRegistration(true)}
                  className="w-full min-h-[46px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg cursor-pointer touch-manipulation"
                >
                  <Camera className="w-4 h-4 text-[#FFE500] shrink-0" />
                  <span>🆕 नया डिलीवरी पार्टनर जुड़ें (लाइव कैमरा KYC)</span>
                </button>
                <p className="text-[11px] text-center text-blue-100/90 leading-snug">
                  🚫 कोई आधार/पैन नहीं · 📸 लाइव सेल्फ़ी व वाहन फ़ोटो · 60 सेकंड में चालू
                </p>
              </div>

              <div className="pt-2 border-t border-white/15 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[11px] text-blue-100/90">
                <button
                  type="button"
                  onClick={() => setLegalModalTab('privacy')}
                  className="font-bold text-[#FFE500] hover:underline cursor-pointer"
                >
                  Privacy Policy (गोपनीयता नीति)
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setLegalModalTab('terms')}
                  className="font-semibold hover:text-white hover:underline cursor-pointer"
                >
                  Terms
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setLegalModalTab('refund')}
                  className="font-semibold hover:text-white hover:underline cursor-pointer"
                >
                  Refund Policy
                </button>
              </div>
            </>
          )}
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

  // --- AUTHENTICATED DELIVERY BOY DASHBOARD ---
  return (
    <div className="min-h-screen w-full bg-[#D81B60] text-slate-900 flex flex-col">
      {/* Dedicated Delivery App Top Header */}
      <header className="sticky top-0 z-30 bg-[#C2185B] border-b border-white/20 text-white shadow-md">
        <div className="max-w-2xl mx-auto px-3 sm:px-5 py-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#FFE500] text-[#0F172A] flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h1 className="font-display font-extrabold text-sm sm:text-base leading-tight truncate">
                {shopName} — {activeRiderName || 'Delivery App'}
              </h1>
              <p className="text-[11px] text-pink-100 truncate">
                {activeRiderName
                  ? `🛵 लॉगिन राइडर: ${activeRiderName}${activeRiderMobile ? ` (+91 ${activeRiderMobile})` : ''}`
                  : 'लाइव डिलीवरी व GPS ट्रैकिंग डैशबोर्ड'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
            <TestRingtoneButton compact tone="dark" />
            <HindiVoiceToggleButton tone="dark" compact />
            <a
              href={`tel:+91${String(
                storeSettings.deliverySupportNumber ||
                  storeSettings.ownerCallNumber ||
                  storeSettings.supportPhone ||
                  storeSettings.whatsappNumber ||
                  '8077113919'
              )
                .replace(/\D/g, '')
                .slice(-10)}`}
              title="ओनर / डिलीवरी सपोर्ट को कॉल करें"
              className="min-h-[38px] px-2.5 rounded-xl bg-emerald-500/90 hover:bg-emerald-500 text-white text-[11px] font-extrabold inline-flex items-center gap-1 touch-manipulation"
            >
              <PhoneCall className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">ओनर कॉल</span>
            </a>
            <button
              type="button"
              onClick={() => void handleCopyShortcut()}
              title="Delivery App Shortcut Link कॉपी करें"
              className="min-h-[38px] px-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
            >
              {copiedAppLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#FFE500]" />
                  <span>लिंक कॉपी हुआ!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[#FFE500]" />
                  <span className="hidden sm:inline">App लिंक</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={async () => {
                await stopGpsWatch(true);
                clearInMemoryAuthToken('delivery');
                setIsUnlocked(false);
              }}
              aria-label="Lock Delivery App"
              className="min-h-[38px] px-2.5 rounded-xl bg-black/25 hover:bg-black/40 text-xs font-bold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
            >
              <Lock className="w-3.5 h-3.5 text-[#FFE500]" />
              <span className="hidden sm:inline">Lock</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await stopGpsWatch(true);
                clearInMemoryAuthToken('delivery');
                setIsUnlocked(false);
                onExitDeliveryApp();
              }}
              aria-label="Exit to Store"
              className="min-h-[38px] px-2.5 rounded-xl bg-red-600/90 hover:bg-red-700 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Exit</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-2xl w-full mx-auto px-3 sm:px-4 py-4 space-y-3.5 pb-12">
        {/* Live Status Feedback Banner */}
        {statusFeedback && (
          <div className="p-3 rounded-2xl bg-emerald-600 text-white text-xs sm:text-sm font-extrabold flex items-center gap-2 shadow-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusFeedback}</span>
          </div>
        )}

        {/* Active Live GPS Broadcasting Pill */}
        {trackingOrderId && (
          <div className="p-3.5 rounded-2xl bg-emerald-950 text-white border border-emerald-500/40 space-y-2 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs sm:text-sm font-extrabold">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
                <span>📍 लाइव GPS चालू है: {trackingOrderId}</span>
              </div>
              <button
                type="button"
                onClick={() => void stopGpsWatch(true)}
                className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>बंद करें</span>
              </button>
            </div>
            {liveCoordsPreview && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-200 tabular-nums">
                <span>
                  Lat: {liveCoordsPreview.lat.toFixed(5)} · Lng:{' '}
                  {liveCoordsPreview.lng.toFixed(5)}
                </span>
                <span className="inline-flex items-center gap-1 font-bold">
                  <Gauge className="w-3.5 h-3.5" />
                  {liveCoordsPreview.speedKmh || 0} km/h · सिंक: {lastSyncText}
                </span>
              </div>
            )}
          </div>
        )}

        {gpsError && (
          <div className="p-3 rounded-2xl bg-red-50 border border-red-200 text-xs font-bold text-red-800 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{gpsError}</span>
          </div>
        )}

        {/* Top Automatic AI Guard (Smart Delivery Assistant) Bar */}
        {(() => {
          const leadOrder = activeDeliveryOrders[0];
          const topGuard = leadOrder
            ? getAutoDeliveryGuardAdvice(leadOrder, {
                otpMismatch: Boolean(otpMismatchByOrder[leadOrder.orderId]),
              })
            : {
                tone: 'info' as const,
                badgeText:
                  scheduledReturnPickupOrders.length > 0
                    ? `${scheduledReturnPickupOrders.length} वापसी पिकअप`
                    : 'लाइव तैयार',
                messageHindi:
                  scheduledReturnPickupOrders.length > 0
                    ? `डिलीवरी गाइड सलाह: अभी ${scheduledReturnPickupOrders.length} वापसी पिकअप पेंडिंग हैं। ऊपर 'वापसी पिकअप' टैब खोलें और ग्राहक से Pickup OTP लेकर ही सामान लें।`
                    : 'डिलीवरी गाइड सलाह: अभी कोई नया ऑर्डर पेंडिंग नहीं है। जैसे ही नया ऑर्डर आएगा, हर स्टेप पर आपको ऑटोमैटिक हिंदी निर्देश मिल जाएंगे।',
                voiceText:
                  scheduledReturnPickupOrders.length > 0
                    ? `अभी ${scheduledReturnPickupOrders.length} वापसी पिकअप बाकी हैं। ग्राहक से पिकअप ओ टी पी लेकर ही सामान लें।`
                    : 'अभी कोई नया ऑर्डर पेंडिंग नहीं है।',
              };

          return (
            <DeliveryAiGuardBar
              title="डिलीवरी गाइड"
              badgeText={
                leadOrder
                  ? `${leadOrder.orderId} · ${topGuard.badgeText}`
                  : topGuard.badgeText
              }
              messageHindi={topGuard.messageHindi}
              tone={topGuard.tone}
              onSpeak={() =>
                speakField('top-ai-guard', topGuard.voiceText, true)
              }
              onOpenAskAi={() => {
                setAiGuardModalOrder(leadOrder || null);
                setIsAiGuardChatOpen(true);
              }}
            />
          );
        })()}

        {/* Today's COD Cash Ledger Card */}
        <section
          aria-label="Today's COD Cash Ledger"
          className="rounded-2xl bg-white border border-slate-200 p-3.5 sm:p-4 shadow-xs space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </span>
              <div>
                <h2 className="font-display font-extrabold text-xs sm:text-sm text-slate-900">
                  आज का COD नकद हिसाब (Today&apos;s COD Cash Ledger)
                </h2>
                <p className="text-[11px] text-slate-500">
                  आज {codCashLedger.todayCodCount} COD डिलीवरी पूरी हुईं
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <FieldVoiceButton
                fieldKey="delivery-cod-ledger"
                tone="pink"
                text={`आज का सी ओ डी हिसाब। आपने आज ${codCashLedger.collectedToday} रुपये कैश लिया है, और ओनर को ${codCashLedger.unsettledInHand} रुपये जमा करना बाकी है।`}
              />
              {codCashLedger.unsettledInHand === 0 ? (
                <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                  ✅ हिसाब पूरा जमा
                </span>
              ) : (
                <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-300 text-[11px] font-extrabold tabular-nums">
                  जमा बाकी: {formatINR(codCashLedger.unsettledInHand)}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-center">
              <p className="text-[10px] font-bold text-slate-500">
                आज लिया COD कैश
              </p>
              <p className="font-display font-extrabold text-sm sm:text-base text-slate-900 tabular-nums mt-0.5">
                {formatINR(codCashLedger.collectedToday)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-center">
              <p className="text-[10px] font-bold text-amber-800">
                ओनर को देना बाकी
              </p>
              <p className="font-display font-extrabold text-sm sm:text-base text-amber-950 tabular-nums mt-0.5">
                {formatINR(codCashLedger.unsettledInHand)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-center">
              <p className="text-[10px] font-bold text-emerald-800">
                रास्ते में COD बाकी
              </p>
              <p className="font-display font-extrabold text-sm sm:text-base text-emerald-950 tabular-nums mt-0.5">
                {formatINR(codCashLedger.activeCodToCollect)}
              </p>
            </div>
          </div>
        </section>

        {/* Daily Earnings & Delivery Status Summary */}
        <section
          aria-label="Daily earnings and delivery status summary"
          className="rounded-2xl bg-gradient-to-br from-emerald-50 via-white to-sky-50 border border-emerald-200 shadow-2xs p-3.5 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <Banknote className="w-4 h-4" />
              </span>
              <div>
                <h2 className="font-display font-extrabold text-xs sm:text-sm text-slate-900">
                  💵 आज की कमाई व डिलीवरी स्टेटस सारांश (Daily Earnings &amp; Status Summary)
                </h2>
                <p className="text-[11px] text-slate-600">
                  ₹{dailyEarningsSummary.perDeliveryFee}/डिलीवरी + ₹
                  {dailyEarningsSummary.perPickupFee}/रिटर्न पिकअप के आधार पर अनुमानित राइडर कमाई
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <FieldVoiceButton
                fieldKey="delivery-daily-earnings"
                tone="pink"
                text={`आज की कुल कमाई ${dailyEarningsSummary.totalEarnings} रुपये। आज ${dailyEarningsSummary.deliveredCount} डिलीवरी और ${dailyEarningsSummary.pickupCount} रिटर्न पिकअप पूरे हुए हैं। अभी ${dailyEarningsSummary.outForDeliveryCount + dailyEarningsSummary.reachedDoorstepCount} ऑर्डर रास्ते या दरवाजे पर हैं।`}
              />
              <span className="px-3 py-1 rounded-xl bg-emerald-700 text-white text-xs sm:text-sm font-black tabular-nums shadow-2xs">
                कमाई: {formatINR(dailyEarningsSummary.totalEarnings)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            <div className="p-2.5 rounded-xl bg-white border border-emerald-200 text-center">
              <p className="text-[10px] font-bold text-emerald-800">
                ✅ डिलीवरी पूरी
              </p>
              <p className="font-display font-extrabold text-sm sm:text-base text-emerald-950 tabular-nums mt-0.5">
                {dailyEarningsSummary.deliveredCount}
              </p>
              <p className="text-[10px] font-bold text-emerald-700 tabular-nums">
                +{formatINR(dailyEarningsSummary.deliveryEarnings)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-white border border-sky-200 text-center">
              <p className="text-[10px] font-bold text-sky-800">
                🚚 रास्ते में (Out)
              </p>
              <p className="font-display font-extrabold text-sm sm:text-base text-sky-950 tabular-nums mt-0.5">
                {dailyEarningsSummary.outForDeliveryCount}
              </p>
              <p className="text-[10px] font-semibold text-sky-700">
                दरवाजे पर: {dailyEarningsSummary.reachedDoorstepCount}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-white border border-slate-200 text-center">
              <p className="text-[10px] font-bold text-slate-600">
                📦 पिकअप / पैक बाकी
              </p>
              <p className="font-display font-extrabold text-sm sm:text-base text-slate-900 tabular-nums mt-0.5">
                {dailyEarningsSummary.pendingPackCount}
              </p>
              <p className="text-[10px] font-semibold text-slate-500">
                रिटर्न पिकअप: {dailyEarningsSummary.pickupCount}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-white border border-indigo-200 text-center">
              <p className="text-[10px] font-bold text-indigo-800">
                📲 UPI / Prepaid पूरी
              </p>
              <p className="font-display font-extrabold text-sm sm:text-base text-indigo-950 tabular-nums mt-0.5">
                {dailyEarningsSummary.upiTodayCount}
              </p>
              <p className="text-[10px] font-semibold text-indigo-700">
                COD नकद: {codCashLedger.todayCodCount}
              </p>
            </div>
            <div className="col-span-2 sm:col-span-1 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-center">
              <p className="text-[10px] font-bold text-rose-800">
                ⚠️ प्रयास विफल (Failed)
              </p>
              <p className="font-display font-extrabold text-sm sm:text-base text-rose-950 tabular-nums mt-0.5">
                {dailyEarningsSummary.attemptFailedCount}
              </p>
              <p className="text-[10px] font-semibold text-rose-700">
                री-अटेम्प्ट बाकी
              </p>
            </div>
          </div>
        </section>

        {/* Rider Assignment Scope Toggle (All vs Assigned to Me) */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-white/95 px-3 py-2 rounded-2xl border border-white/60 shadow-2xs">
          <span className="text-[11px] font-extrabold text-slate-700">
            🎯 डिलीवरी बॉय टास्क फ़िल्टर:
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAssignmentScopeFilter('all')}
              className={`min-h-[34px] px-3 rounded-xl text-[11px] font-extrabold cursor-pointer touch-manipulation ${
                assignmentScopeFilter === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              सभी ({activeDeliveryOrders.length + scheduledReturnPickupOrders.length})
            </button>
            <button
              type="button"
              onClick={() => setAssignmentScopeFilter('mine')}
              className={`min-h-[34px] px-3 rounded-xl text-[11px] font-extrabold cursor-pointer touch-manipulation ${
                assignmentScopeFilter === 'mine'
                  ? 'bg-indigo-700 text-white'
                  : 'bg-indigo-50 text-indigo-900 border border-indigo-200 hover:bg-indigo-100'
              }`}
            >
              मेरे असाइन ({myAssignedDeliveryOrdersCount + myAssignedPickupsCount})
            </button>
          </div>
        </div>

        {/* Filter Tabs: Active Deliveries | Return Pickups | Delivered Today */}
        <div className="grid grid-cols-3 gap-1.5 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-2xs">
          <button
            type="button"
            onClick={() => {
              setViewFilter('active');
              speakField(
                'delivery-tab-active',
                `डिलीवरी सूची खोली गई है। अभी ${visibleActiveDeliveryOrders.length} ऑर्डर बाकी हैं।`,
                true
              );
            }}
            className={`min-h-[44px] px-1.5 rounded-xl text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 cursor-pointer touch-manipulation ${
              viewFilter === 'active'
                ? 'bg-[#1D4ED8] text-white shadow-xs'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Truck className="w-4 h-4 shrink-0" />
            <span className="text-center leading-tight">
              डिलीवरी ({visibleActiveDeliveryOrders.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewFilter('return_pickups');
              speakField(
                'delivery-tab-returns',
                `वापसी पिकअप सूची खोली गई है। अभी ${visibleReturnPickupOrders.length} पिकअप बाकी हैं।`,
                true
              );
            }}
            className={`min-h-[44px] px-1.5 rounded-xl text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 cursor-pointer touch-manipulation relative ${
              viewFilter === 'return_pickups'
                ? 'bg-[#D81B60] text-white shadow-xs'
                : visibleReturnPickupOrders.length > 0
                  ? 'bg-rose-50 text-rose-900 border border-rose-300'
                  : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <RotateCcw className="w-4 h-4 shrink-0" />
            <span className="text-center leading-tight">
              🔙 वापसी पिकअप ({visibleReturnPickupOrders.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              setViewFilter('delivered_today');
              speakField(
                'delivery-tab-delivered',
                `पूरे हुए ऑर्डर और History खोली गई है। कुल ${riderHistoryOrders.length} ऑर्डर सुरक्षित हैं।`,
                true
              );
            }}
            className={`min-h-[44px] px-1.5 rounded-xl text-[11px] sm:text-xs font-extrabold inline-flex flex-col sm:flex-row items-center justify-center gap-1 cursor-pointer touch-manipulation ${
              viewFilter === 'delivered_today'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-slate-700 hover:bg-slate-50'
            }`}
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="text-center leading-tight">
              पूरे हुए / History ({riderHistoryOrders.length})
            </span>
          </button>
        </div>

        {/* Dedicated Return Pickups Tab (ONLY pending reverse pickups — completed ones live in History) */}
        {viewFilter === 'return_pickups' ? (
          <div className="space-y-3.5">
            {visibleReturnPickupOrders.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center space-y-2 shadow-2xs">
                <RotateCcw className="w-10 h-10 text-rose-400 mx-auto" />
                <p className="font-display font-extrabold text-base text-slate-900">
                  अभी कोई वापसी पिकअप (Return Pickup) पेंडिंग नहीं है!
                </p>
                <p className="text-xs text-slate-500">
                  जैसे ही ओनर किसी ग्राहक का रिटर्न या एक्सचेंज पिकअप मंज़ूर करेंगे, वह यहाँ लाइव दिख जाएगा।
                </p>
              </div>
            ) : (
              <>
                {visibleReturnPickupOrders.map((order) => {
                  const rr = order.returnRequest!;
                  const isBusy = updatingOrderId === order.orderId;
                  const origDeliveryRiderName =
                    rr.deliveryRiderName ||
                    order.deliveredByRiderName ||
                    order.assignedRiderName;
                  const pickupAssignedName =
                    rr.pickupRiderName || rr.assignedDeliveryBoyName;
                  const pickupAssignedId =
                    rr.pickupRiderId || rr.assignedDeliveryBoyId;
                  const pickupDeliveryStatus = rr.deliveryStatus || 'Assigned';
                  const assignedToMeFlag = isAssignedToMe(
                    pickupAssignedId,
                    pickupAssignedName
                  );
                  const returnIdLabel = `RET-${order.orderId.replace(/^ORD-?/i, '')}`;
                  const dropDestination =
                    rr.dropDestination || getReturnDropDestination(order);
                  const cashInstruction = getStandardReturnCashInstruction(rr);
                  const hasDefectClaim =
                    typeof rr.defectClaimLogged === 'boolean'
                      ? rr.defectClaimLogged
                      : isDefectClaimReason(rr.reason, rr.subReason);
                  const transferKey = `return:${order.orderId}`;
                  const isTransferPanelOpen = transferOpenKey === transferKey;
                  const otherActiveRiders = availableRiders.filter(
                    (r) => r.active && r.id !== activeRiderId
                  );
                  const fullAddress = normalizeAddressText(
                    [
                      order.address,
                      order.landmark ? `Near ${order.landmark}` : '',
                      order.cityState,
                      order.pincode,
                    ]
                      .filter(Boolean)
                      .join(', ')
                  );
                  const hasCustomerGps =
                    typeof order.customerLat === 'number' &&
                    typeof order.customerLng === 'number' &&
                    Number.isFinite(order.customerLat) &&
                    Number.isFinite(order.customerLng);
                  const googleMapsNavUrl = hasCustomerGps
                    ? `https://www.google.com/maps/dir/?api=1&destination=${order.customerLat},${order.customerLng}&travelmode=driving`
                    : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                        `${fullAddress}, India`
                      )}&travelmode=driving`;

                  return (
                    <article
                      key={order.orderId}
                      className={`rounded-2xl bg-white border-2 shadow-xs p-4 space-y-3 ${
                        assignedToMeFlag
                          ? 'border-indigo-500 ring-2 ring-indigo-100'
                          : 'border-rose-300'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-display font-extrabold text-sm sm:text-base text-slate-900 tabular-nums">
                              {returnIdLabel}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold tabular-nums">
                              ऑर्डर: {order.orderId}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-rose-600 text-white text-[10px] font-extrabold">
                              🔙 Pickup Scheduled
                            </span>
                            {hasDefectClaim && (
                              <span className="px-2 py-0.5 rounded-md bg-rose-100 border border-rose-300 text-rose-900 text-[10px] font-extrabold">
                                ⚠️ दोष जाँच
                              </span>
                            )}
                            {pickupAssignedName && (
                              <span
                                className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold ${
                                  pickupDeliveryStatus === 'Transfer Requested'
                                    ? 'bg-amber-100 border-amber-300 text-amber-950'
                                    : pickupDeliveryStatus === 'Confirmed'
                                      ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                                      : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                                }`}
                              >
                                {assignedToMeFlag ? '🎯 आपका पिकअप' : `🛵 ${pickupAssignedName}`}{' '}
                                · {pickupDeliveryStatus}
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-extrabold text-rose-800 mt-0.5">
                            {rr.requestType === 'exchange'
                              ? '🔄 साइज़ / एक्सचेंज पिकअप (Exchange Pickup)'
                              : '💸 वापसी व रिफंड पिकअप (Return Pickup)'}
                          </p>
                          {origDeliveryRiderName &&
                            pickupAssignedName &&
                            origDeliveryRiderName !== pickupAssignedName && (
                              <p className="text-[11px] font-bold text-indigo-800 mt-0.5">
                                डिलीवरी: {origDeliveryRiderName} → पिकअप: {pickupAssignedName}
                              </p>
                            )}
                        </div>
                        <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 text-xs font-extrabold tabular-nums">
                          {order.items.reduce((s, i) => s + i.quantity, 0)} आइटम
                        </span>
                      </div>

                      {/* Cash / Refund Instruction & Drop Destination */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-extrabold text-emerald-950">
                          💵 कैश / रिफंड निर्देश: {cashInstruction}
                        </div>
                        <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-[11px] font-extrabold text-indigo-950">
                          🏬 ड्रॉप स्थान: {dropDestination}
                        </div>
                      </div>

                      {/* Customer Details + 2-Step Smart Call (Masked Phone Number) */}
                      <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-display font-extrabold text-sm text-slate-900 truncate">
                              {order.customerName}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span className="text-xs font-mono font-bold text-slate-600 tabular-nums">
                                {maskIndianMobile(order.customerMobile)}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                                🔒 नंबर सुरक्षित
                              </span>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setActiveCallOrder(order)}
                            className="min-h-[44px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs shrink-0 cursor-pointer touch-manipulation"
                          >
                            <PhoneCall className="w-4 h-4 shrink-0" />
                            <span>📞 ग्राहक को कॉल करें</span>
                          </button>
                        </div>
                        <p className="text-xs font-semibold text-slate-700 leading-snug flex items-start gap-1.5">
                          <MapPin className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <span>{fullAddress}</span>
                        </p>
                      </div>

                      {/* 1-Tap Google Maps Navigation */}
                      <a
                        href={googleMapsNavUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full min-h-[46px] px-4 rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] active:scale-[0.98] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-xs touch-manipulation"
                      >
                        <Navigation className="w-4 h-4 shrink-0" />
                        <span>📍 Google Maps रास्ता (Navigate)</span>
                        <ExternalLink className="w-3.5 h-3.5 opacity-80 shrink-0" />
                      </a>

                      {/* Items & Customer Uploaded Photo for Doorstep Inspection */}
                      <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 space-y-2.5">
                        <p className="text-[11px] font-extrabold text-amber-950">
                          🔍 डोरस्टेप जांच (Inspect Item &amp; Original Tag):
                        </p>

                        {/* Visual Product Cards with 60x60 thumbnail + full product name + exact rate */}
                        <div className="space-y-2">
                          {order.items.map((it) => {
                            const thumbUrl = resolveItemPhoto(it);
                            const itemRate =
                              Number(it.unitPrice) ||
                              Math.round(
                                (Number(it.lineTotal) || 0) /
                                  Math.max(1, it.quantity || 1)
                              );
                            return (
                              <div
                                key={it.id}
                                className="flex items-center gap-2.5 p-2 rounded-xl bg-white border border-amber-200/80 shadow-2xs"
                              >
                                {thumbUrl ? (
                                  <img
                                    src={thumbUrl}
                                    alt={it.title}
                                    className="w-[60px] h-[60px] rounded-xl object-cover border border-slate-200 shrink-0"
                                    loading="lazy"
                                    decoding="async"
                                  />
                                ) : (
                                  <div className="w-[60px] h-[60px] rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0">
                                    <Package className="w-6 h-6 text-slate-400" />
                                  </div>
                                )}
                                <div className="min-w-0 flex-1 space-y-1">
                                  <p className="text-xs font-extrabold text-slate-900 leading-snug break-words">
                                    {it.title}
                                  </p>
                                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-extrabold">
                                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800">
                                      Qty: {it.quantity}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                                      ₹{itemRate}
                                    </span>
                                    {it.selectedSize && (
                                      <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-800 border border-purple-200">
                                        साइज़: {it.selectedSize}
                                      </span>
                                    )}
                                    {it.selectedColor && (
                                      <span className="px-2 py-0.5 rounded-md bg-sky-50 text-sky-900 border border-sky-200">
                                        रंग: {it.selectedColor}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {(() => {
                          const li = rr.liveInspection;
                          const orderedThumb =
                            li?.orderedProductImageUrl ||
                            (order.items[0] ? resolveItemPhoto(order.items[0]) : '');
                          const isWrongItemVerified = Boolean(
                            li?.isWrongItemConfirmed ||
                              (/गलत|दूसरा|wrong/i.test(rr.reason) &&
                                li?.productMatchStatus === 'mismatched')
                          );
                          return (
                            <>
                              {isWrongItemVerified && (
                                <div className="p-2.5 rounded-xl bg-amber-100 border-2 border-amber-400 text-amber-950 text-xs font-extrabold space-y-1">
                                  <p>
                                    ⚠️ गलत सामान पुष्टि (Wrong Item Confirmed) — पिकअप पर फिजिकल जाँच ज़रूरी!
                                  </p>
                                  <p className="text-[11px] font-bold text-amber-900">
                                    कृपया नीचे दी गई ऑर्डर फ़ोटो व ग्राहक की लाइव फ़ोटो देखकर मिलाएं कि वास्तव में ऑर्डर से दूसरा सामान आया था।
                                  </p>
                                </div>
                              )}

                              <div className="grid grid-cols-2 gap-2">
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-1.5 text-center">
                                  <p className="text-[10px] font-extrabold text-slate-700 mb-1 truncate">
                                    ऑर्डर किया गया सामान
                                  </p>
                                  {orderedThumb ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setZoomedPickupPhotoUrl(orderedThumb)
                                      }
                                      className="relative w-full rounded-lg overflow-hidden cursor-pointer block"
                                    >
                                      <img
                                        src={orderedThumb}
                                        alt="Ordered store item"
                                        className="w-full h-20 object-cover bg-white"
                                        loading="lazy"
                                        decoding="async"
                                      />
                                      <span className="absolute bottom-0 inset-x-0 bg-slate-900/75 text-white text-[9px] font-bold py-0.5 text-center">
                                        🔍 बड़ा देखें
                                      </span>
                                    </button>
                                  ) : (
                                    <div className="w-full h-20 rounded-lg bg-slate-200 flex items-center justify-center text-[10px] text-slate-500 font-bold">
                                      {order.items[0]?.title || 'Ordered Item'}
                                    </div>
                                  )}
                                </div>

                                <div className="rounded-xl border-2 border-amber-400 bg-amber-50/40 p-1.5 text-center">
                                  <p className="text-[10px] font-extrabold text-amber-950 mb-1 truncate">
                                    ग्राहक की लाइव फ़ोटो
                                  </p>
                                  {rr.photoDataUrl ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setZoomedPickupPhotoUrl(rr.photoDataUrl)
                                      }
                                      className="relative w-full rounded-lg overflow-hidden cursor-pointer block"
                                    >
                                      <img
                                        src={rr.photoDataUrl}
                                        alt="Customer Return Photo"
                                        className="w-full h-20 object-cover"
                                        loading="lazy"
                                        decoding="async"
                                      />
                                      <span className="absolute bottom-0 inset-x-0 bg-slate-900/80 text-white text-[9px] font-bold py-0.5 text-center">
                                        🔍 बड़ा देखें
                                      </span>
                                    </button>
                                  ) : (
                                    <div className="w-full h-20 rounded-lg bg-slate-200 flex items-center justify-center text-[10px] text-slate-500 font-bold">
                                      No Photo
                                    </div>
                                  )}
                                </div>
                              </div>

                              <div className="min-w-0 flex-1 text-xs space-y-1 text-slate-800">
                                <p className="font-bold text-slate-900">
                                  कारण: {rr.reason}
                                </p>
                                {rr.subReason && (
                                  <p className="font-extrabold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1 inline-block">
                                    सटीक वजह: {rr.subReason}
                                  </p>
                                )}
                                {rr.note && (
                                  <p className="text-slate-700 font-semibold">
                                    ग्राहक नोट: {rr.note}
                                  </p>
                                )}
                                {rr.requestType === 'exchange' &&
                                  (rr.preferredSize || li?.selectedNewSize) && (
                                    <p className="inline-flex flex-wrap items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 border border-blue-200 font-extrabold text-blue-900 text-[11px]">
                                      🔄 Exchange:{' '}
                                      {order.items[0]?.selectedSize || 'Standard'} →{' '}
                                      {li?.selectedNewSize || rr.preferredSize}
                                    </p>
                                  )}
                                {li && (
                                  <div className="p-2 rounded-lg bg-indigo-50 border border-indigo-200 space-y-1 text-[11px]">
                                    <p className="font-extrabold text-indigo-950 flex items-center gap-1">
                                      <Bot className="w-3.5 h-3.5 shrink-0" />
                                      <span>
                                        ग्राहक जाँच रिपोर्ट:{' '}
                                        {isWrongItemVerified
                                          ? '✅ गलत सामान पुष्टि (ऑर्डर से दूसरा सामान आया)'
                                          : li.productMatchStatus === 'mismatched'
                                            ? '❌ सामान मैच: गलत'
                                            : '✅ सामान मैच: सही'}
                                      </span>
                                    </p>
                                    {li.visibleItemObservedHindi && (
                                      <p className="font-bold text-slate-800">
                                        कैमरे में दिखा: {li.visibleItemObservedHindi}
                                      </p>
                                    )}
                                    <p className="font-bold text-slate-700">
                                      स्थिति/निर्णय:{' '}
                                      {li.defectDetailsHindi ||
                                        (li.hasDefectOrDamage ? 'खराबी मिली' : 'साफ़ हालत')}
                                      {li.aiVerdictOption
                                        ? ` · फैसला: ${li.aiVerdictOption}`
                                        : ''}
                                    </p>
                                  </div>
                                )}
                              </div>
                            </>
                          );
                        })()}
                      </div>

                      {/* Pickup Quick Actions: Confirm / Accept, Mark Picked Up, Transfer */}
                      <div className="space-y-2">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <button
                            type="button"
                            disabled={
                              isBusy || pickupDeliveryStatus === 'Confirmed'
                            }
                            onClick={() =>
                              void handleConfirmReturnPickupAssignment(order)
                            }
                            className={`min-h-[44px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation ${
                              pickupDeliveryStatus === 'Confirmed'
                                ? 'bg-emerald-50 text-emerald-800 border-2 border-emerald-400 cursor-default'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                            }`}
                          >
                            <CheckCircle2 className="w-4 h-4 shrink-0" />
                            <span>
                              {pickupDeliveryStatus === 'Confirmed'
                                ? '✅ पिकअप स्वीकृत (Confirmed)'
                                : 'पिकअप स्वीकार करें (Confirm / Accept)'}
                            </span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              if (activePickupOrderId !== order.orderId) {
                                setActivePickupOrderId(order.orderId);
                                setPickupConditionChecked(false);
                                setPickupOtpInput('');
                                setPickupOtpError('');
                              } else {
                                void handleConfirmReversePickup(order);
                              }
                            }}
                            className="min-h-[44px] px-3 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
                          >
                            <Package className="w-4 h-4 shrink-0" />
                            <span>पिकअप पूरा हुआ (Picked Up / Completed)</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              setTransferOpenKey((cur) =>
                                cur === transferKey ? null : transferKey
                              )
                            }
                            className="min-h-[44px] px-3 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                          >
                            <ArrowLeftRight className="w-4 h-4 shrink-0" />
                            <span>अन्य डिलीवरी बॉय को भेजें (Transfer)</span>
                          </button>
                        </div>

                        {isTransferPanelOpen && (
                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                            <p className="text-xs font-extrabold text-amber-950">
                              🔁 वापसी पिकअप ट्रांसफर करें (अन्य राइडर चुनें या एडमिन को सूचना भेजें):
                            </p>
                            {otherActiveRiders.length > 0 && (
                              <select
                                value={transferTargetRiderId[transferKey] || ''}
                                onChange={(e) =>
                                  setTransferTargetRiderId((prev) => ({
                                    ...prev,
                                    [transferKey]: e.target.value,
                                  }))
                                }
                                className="w-full h-10 px-3 rounded-lg bg-white border border-amber-300 text-xs font-bold text-slate-900"
                              >
                                <option value="">
                                  -- एडमिन को ट्रांसफर अनुरोध भेजें --
                                </option>
                                {otherActiveRiders.map((r) => (
                                  <option key={r.id} value={r.id}>
                                    🛵 {r.name} ({r.mobileMasked})
                                  </option>
                                ))}
                              </select>
                            )}
                            <input
                              type="text"
                              value={transferReasonDraft[transferKey] || ''}
                              onChange={(e) =>
                                setTransferReasonDraft((prev) => ({
                                  ...prev,
                                  [transferKey]: e.target.value,
                                }))
                              }
                              placeholder="वैकल्पिक कारण (जैसे: मैं दूसरे रूट पर हूँ)"
                              className="w-full h-10 px-3 rounded-lg bg-white border border-amber-300 text-xs font-semibold text-slate-900"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleTransferReturnPickupAssignment(
                                    order,
                                    { autoReroute: true }
                                  )
                                }
                                className="flex-1 min-h-[40px] px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold cursor-pointer"
                              >
                                {transferTargetRiderId[transferKey]
                                  ? '✅ चुने गए राइडर को भेजें'
                                  : '⚡ ऑटो-ट्रांसफर / छोड़ें'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setTransferOpenKey(null)}
                                className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                              >
                                रद्द करें
                              </button>
                            </div>
                          </div>
                        )}
                      </div>

                      {/* STRICT PRIVACY: pickupOtp is NEVER shown here — Rider must verify condition & enter customer's 4-digit Pickup OTP */}
                      {activePickupOrderId === order.orderId ? (
                        <div className="p-3.5 rounded-xl bg-rose-50 border-2 border-rose-400 space-y-3">
                          {/* Rider Doorstep Gemini Vision AI Verification */}
                          {(() => {
                            const riderPhoto =
                              riderInspectPhotoByOrder[order.orderId];
                            const riderLoading =
                              riderInspectLoadingByOrder[order.orderId];
                            const riderError =
                              riderInspectErrorByOrder[order.orderId];
                            const riderReport =
                              riderInspectReportByOrder[order.orderId];
                            const orderedThumb = order.items[0]
                              ? resolveItemPhoto(order.items[0])
                              : '';

                            return (
                              <div className="p-3 rounded-xl bg-white border border-indigo-200 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-xs font-extrabold text-indigo-950 flex items-center gap-1.5">
                                    <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
                                    <span>
                                      🤖 डोरस्टेप स्मार्ट सामान जाँच (Live Photo / Video)
                                    </span>
                                  </p>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  <label className="min-h-[44px] px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation">
                                    <Camera className="w-4 h-4 shrink-0" />
                                    <span>
                                      {riderPhoto
                                        ? '🔄 लाइव फ़ोटो दोबारा लें'
                                        : '📸 लाइव फ़ोटो लें (स्मार्ट जाँच)'}
                                    </span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      capture="environment"
                                      onChange={(e) =>
                                        void handleRiderAiMediaUpload(order, e)
                                      }
                                      className="sr-only"
                                    />
                                  </label>
                                  <label className="min-h-[44px] px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation">
                                    <Video className="w-4 h-4 shrink-0" />
                                    <span>🎥 लाइव वीडियो रिकॉर्ड करें</span>
                                    <input
                                      type="file"
                                      accept="video/*"
                                      capture="environment"
                                      onChange={(e) =>
                                        void handleRiderAiMediaUpload(order, e)
                                      }
                                      className="sr-only"
                                    />
                                  </label>
                                </div>

                                {riderLoading && (
                                  <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center gap-2 text-xs font-bold text-indigo-900">
                                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                                    <span>
                                      स्मार्ट जांच असली ऑर्डर फोटो व कैटेगरी से टूट-फूट/कटा-फटा/खराबी की जाँच कर रहा है...
                                    </span>
                                  </div>
                                )}

                                {riderError && (
                                  <p className="text-xs font-extrabold text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
                                    ⚠️ {riderError}
                                  </p>
                                )}

                                {riderPhoto && !riderLoading && (
                                  <div className="grid grid-cols-2 gap-2">
                                    <div className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-center">
                                      <p className="text-[10px] font-extrabold text-slate-600 mb-1">
                                        ऑर्डर किया गया पीस
                                      </p>
                                      {orderedThumb ? (
                                        <img
                                          src={orderedThumb}
                                          alt="Ordered item"
                                          className="w-full h-20 object-cover rounded-md"
                                          loading="lazy"
                                          decoding="async"
                                        />
                                      ) : (
                                        <div className="w-full h-20 rounded-md bg-slate-200 flex items-center justify-center text-[10px] text-slate-500 font-bold">
                                          Catalog Item
                                        </div>
                                      )}
                                    </div>
                                    <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-1.5 text-center">
                                      <p className="text-[10px] font-extrabold text-indigo-800 mb-1">
                                        राइडर की लाइव फोटो
                                      </p>
                                      <img
                                        src={riderPhoto}
                                        alt="Rider doorstep capture"
                                        className="w-full h-20 object-cover rounded-md"
                                        loading="lazy"
                                        decoding="async"
                                      />
                                    </div>
                                  </div>
                                )}

                                {riderReport && (
                                  <div
                                    className={`p-2.5 rounded-xl border space-y-1.5 text-xs ${
                                      riderReport.productMatchStatus ===
                                      'mismatched'
                                        ? 'bg-red-50 border-red-400'
                                        : 'bg-emerald-50 border-emerald-300'
                                    }`}
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                                      <p className="font-extrabold text-slate-900">
                                        📋 स्मार्ट जांच रिपोर्ट ({riderReport.confidenceScore}%)
                                      </p>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          speakField(
                                            `rider-report-speak-${order.orderId}-${Date.now()}`,
                                            riderReport.productMatchStatus ===
                                              'mismatched'
                                              ? 'डिलीवरी गाइड चेतावनी! गलत सामान! यह ऑर्डर किया गया पीस नहीं है।'
                                              : `डिलीवरी गाइड रिपोर्ट। सामान मैच सही है। ${
                                                  riderReport.hasDefectOrDamage
                                                    ? `खराबी मिली: ${riderReport.defectDetailsHindi}।`
                                                    : 'सामान में कोई टूट-फूट या खराबी नहीं है।'
                                                } स्मार्ट फैसला: ${riderReport.aiVerdictOption}।`,
                                            true
                                          )
                                        }
                                        className="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                                      >
                                        <Volume2 className="w-3 h-3" />
                                        <span>सुनें</span>
                                      </button>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px] font-extrabold">
                                      <div
                                        className={`px-2 py-1 rounded-lg border ${
                                          riderReport.productMatchStatus ===
                                          'mismatched'
                                            ? 'bg-red-100 border-red-300 text-red-900'
                                            : 'bg-white border-emerald-200 text-emerald-900'
                                        }`}
                                      >
                                        सामान मैच:{' '}
                                        {riderReport.productMatchStatus ===
                                        'mismatched'
                                          ? 'गलत ✗'
                                          : 'सही ✓'}
                                      </div>
                                      <div
                                        className={`px-2 py-1 rounded-lg border ${
                                          riderReport.hasDefectOrDamage
                                            ? 'bg-amber-100 border-amber-300 text-amber-950'
                                            : 'bg-white border-emerald-200 text-emerald-900'
                                        }`}
                                      >
                                        टूटा-फूटा / कटा-फटा / खराबी:{' '}
                                        {riderReport.hasDefectOrDamage
                                          ? 'हाँ'
                                          : 'नहीं'}
                                      </div>
                                      <div className="px-2 py-1 rounded-lg bg-white border border-indigo-200 text-indigo-950">
                                        स्मार्ट फैसला: {riderReport.aiVerdictOption}
                                      </div>
                                    </div>
                                    {riderReport.detectedCategoryHindi && (
                                      <p className="text-[11px] font-extrabold text-indigo-900">
                                        श्रेणी: {riderReport.detectedCategoryHindi}
                                      </p>
                                    )}
                                    {riderReport.defectDetailsHindi && (
                                      <p className="text-[11px] font-bold text-slate-800">
                                        विवरण: {riderReport.defectDetailsHindi}
                                      </p>
                                    )}
                                    {riderReport.productMatchStatus ===
                                      'mismatched' && (
                                      <p className="p-2 rounded-lg bg-red-600 text-white text-xs font-extrabold leading-snug">
                                        ❌ गलत सामान! यह ऑर्डर किया गया पीस नहीं है।
                                      </p>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })()}

                          <label className="flex items-start gap-2.5 text-xs font-extrabold text-slate-900 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={pickupConditionChecked}
                              onChange={(e) => {
                                setPickupConditionChecked(e.target.checked);
                                setPickupOtpError('');
                              }}
                              className="mt-0.5 w-4 h-4 rounded accent-rose-600 shrink-0"
                            />
                            <span>
                              मैंने ग्राहक के दरवाज़े पर सामान का असली टैग, पैकिंग और हालत फ़ोटो से मिला ली है (Tag &amp; Condition Verified)
                            </span>
                          </label>

                          <div className="p-3 rounded-xl bg-white border border-rose-300 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <label
                                htmlFor={`pickup-otp-${order.orderId}`}
                                className="text-xs font-extrabold text-rose-950 flex items-center gap-1.5"
                              >
                                <KeyRound className="w-4 h-4 text-rose-700 shrink-0" />
                                <span>
                                  ग्राहक से 4-अंकों का पिकअप OTP पूछकर डालें
                                </span>
                              </label>
                              <FieldVoiceButton
                                fieldKey={`pickup-otp-${order.orderId}`}
                                tone="pink"
                                text="ग्राहक के पास दिख रहा 4 अंकों का वापसी पिकअप ओ टी पी पूछकर इस बॉक्स में लिखें और पिक्ड अप बटन दबाएं।"
                              />
                            </div>
                            <input
                              id={`pickup-otp-${order.orderId}`}
                              type="tel"
                              inputMode="numeric"
                              maxLength={4}
                              value={pickupOtpInput}
                              onFocus={() =>
                                speakField(
                                  `pickup-otp-${order.orderId}`,
                                  'ग्राहक से 4 अंकों का पिकअप ओ टी पी पूछकर यहाँ डालें।'
                                )
                              }
                              onChange={(e) => {
                                setPickupOtpInput(
                                  e.target.value.replace(/\D/g, '').slice(0, 4)
                                );
                                setPickupOtpError('');
                              }}
                              placeholder="••••"
                              className="w-full h-12 rounded-xl bg-rose-50 border-2 border-rose-400 text-center font-mono font-black text-2xl tracking-[0.45em] text-rose-950 focus:outline-none focus:ring-2 focus:ring-rose-600"
                            />
                            {pickupOtpError && (
                              <p className="text-xs font-extrabold text-red-700 text-center">
                                ❌ {pickupOtpError}
                              </p>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              disabled={
                                isBusy ||
                                riderInspectReportByOrder[order.orderId]
                                  ?.productMatchStatus === 'mismatched'
                              }
                              onClick={() => handleConfirmReversePickup(order)}
                              className="min-h-[46px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer touch-manipulation"
                            >
                              {isBusy ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Check className="w-4 h-4" />
                              )}
                              <span>📦 Picked Up (सामान ले लिया गया)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActivePickupOrderId(null);
                                setPickupConditionChecked(false);
                                setPickupOtpInput('');
                                setPickupOtpError('');
                              }}
                              className="min-h-[46px] px-3 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer touch-manipulation"
                            >
                              वापस जाएं
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setActivePickupOrderId(order.orderId);
                            setPickupConditionChecked(false);
                            setPickupOtpInput('');
                            setPickupOtpError('');
                          }}
                          className="w-full min-h-[48px] px-4 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] active:scale-[0.98] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation"
                        >
                          <Package className="w-4 h-4 shrink-0" />
                          <span>
                            📦 सामान जांचें व OTP से पिकअप पूरा करें (Mark Picked Up)
                          </span>
                        </button>
                      )}
                    </article>
                  );
                })}

              </>
            )}
          </div>
        ) : viewFilter === 'delivered_today' ? (
          <div className="space-y-3">
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-emerald-950">
                <p className="font-extrabold">
                  📦 पूरे हुए ऑर्डर / History ({riderHistoryOrders.length})
                </p>
                <p className="text-[11px] text-emerald-800">
                  डिलीवर, विफल, रद्द व वापसी पिकअप पूरा होते ही एक्टिव स्क्रीन से हटकर यहाँ सुरक्षित सेव हो जाते हैं।
                </p>
              </div>
              {unarchivedCompletedForRider.length > 0 && (
                <button
                  type="button"
                  disabled={bulkArchiveBusy}
                  onClick={() => void handleBulkArchiveRiderHistory(false)}
                  className="min-h-[38px] px-3 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-[11px] font-extrabold cursor-pointer touch-manipulation"
                >
                  {bulkArchiveBusy
                    ? 'आर्काइव हो रहा है...'
                    : `🧹 पुराने आर्काइव करें (${unarchivedCompletedForRider.length})`}
                </button>
              )}
            </div>

            {/* End-of-Day Cash / UPI Reconciliation & Return-Handover Checklist */}
            <div className="rounded-2xl bg-white border-2 border-slate-200 p-3.5 space-y-2.5 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold text-slate-900">
                  📊 दिन का हिसाब (EOD Cash / UPI Reconciliation)
                </p>
                <span className="text-[11px] font-bold text-slate-500">
                  आज डिलीवर: {deliveredTodayOrders.length} · पिकअप: {pickedUpTodayOrders.length}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-extrabold tabular-nums">
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-950">
                  <p className="text-[10px] font-bold text-amber-800">आज Cash मिला</p>
                  <p className="text-sm">{formatINR(codCashLedger.collectedToday)}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-red-900">
                  <p className="text-[10px] font-bold text-red-700">ओनर को जमा बाकी</p>
                  <p className="text-sm">{formatINR(codCashLedger.unsettledInHand)}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
                  <p className="text-[10px] font-bold text-emerald-700">जमा हो चुका</p>
                  <p className="text-sm">{formatINR(codCashLedger.settledToday)}</p>
                </div>
                <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900">
                  <p className="text-[10px] font-bold text-indigo-700">आज UPI-QR मिला</p>
                  <p className="text-sm">{formatINR(codCashLedger.upiTodayAmount)}</p>
                </div>
              </div>
              {lastClosedBatchForRider && (
                <p className="text-[11px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                  🔒 पिछला बैच लॉक: {lastClosedBatchForRider.dateLabel} ({lastClosedBatchForRider.approvedAt}) · {lastClosedBatchForRider.deliveredCount} डिलीवर · Cash {formatINR(lastClosedBatchForRider.codCash)}
                </p>
              )}
              {onCloseRiderShift && (
                <div className="pt-1">
                  {!shiftCloseConfirmOpen ? (
                    <button
                      type="button"
                      disabled={
                        shiftCloseBusy ||
                        (deliveredTodayOrders.length === 0 &&
                          codCashLedger.unsettledInHand === 0 &&
                          codCashLedger.upiTodayAmount === 0 &&
                          pickedUpTodayOrders.length === 0)
                      }
                      onClick={() => setShiftCloseConfirmOpen(true)}
                      className="w-full min-h-[42px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 text-white text-xs font-extrabold cursor-pointer disabled:cursor-default touch-manipulation"
                    >
                      ✅ दिन का हिसाब बंद करें (Close Day Shift &amp; Reset to 0)
                    </button>
                  ) : (
                    <div className="p-3 rounded-xl bg-amber-50 border-2 border-amber-400 space-y-2 text-xs">
                      <p className="font-extrabold text-amber-950">
                        क्या आज का हिसाब स्थायी बैच में लॉक कर दें? (डिलीवर: {deliveredTodayOrders.length}, Cash: {formatINR(codCashLedger.unsettledInHand || codCashLedger.collectedToday)}, UPI-QR: {formatINR(codCashLedger.upiTodayAmount)}) — रिकॉर्ड एडमिन लेजर में हमेशा सुरक्षित रहेगा और आपकी स्क्रीन 0 से शुरू होगी।
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={shiftCloseBusy}
                          onClick={() => void handleCloseCurrentRiderShift()}
                          className="flex-1 min-h-[40px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-extrabold cursor-pointer"
                        >
                          {shiftCloseBusy ? 'लॉक हो रहा है...' : 'हाँ, बैच लॉक करें'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setShiftCloseConfirmOpen(false)}
                          className="min-h-[40px] px-3 rounded-lg bg-white border border-slate-300 text-slate-700 font-bold cursor-pointer"
                        >
                          रद्द करें
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              {(() => {
                const handoverItems = riderHistoryOrders.filter(
                  (o) =>
                    o.returnRequest?.status === 'Picked Up' ||
                    (o.status !== 'Delivered' &&
                      Boolean(o.lastDeliveryAttemptReason))
                );
                if (handoverItems.length === 0) return null;
                return (
                  <div className="pt-2 border-t border-slate-200 space-y-1.5">
                    <p className="text-[11px] font-extrabold text-slate-800">
                      📋 रिटर्न / विफल पार्सल हैंडओवर चेकलिस्ट ({handoverItems.length})
                    </p>
                    <div className="space-y-1.5 max-h-40 overflow-y-auto">
                      {handoverItems.slice(0, 12).map((item) => {
                        const checked = Boolean(returnHandoverChecked[item.orderId]);
                        return (
                          <label
                            key={`ho-${item.orderId}`}
                            className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer ${
                              checked
                                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                                : 'bg-slate-50 border-slate-200 text-slate-800'
                            }`}
                          >
                            <span className="inline-flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleReturnHandover(item.orderId)}
                                className="w-4 h-4 rounded accent-emerald-600 shrink-0"
                              />
                              <span className="truncate">
                                {item.orderId} · {stripCopyLabel(item.customerName)} (
                                {item.returnRequest?.status === 'Picked Up'
                                  ? 'वापसी पिकअप'
                                  : 'विफल पार्सल'}
                                )
                              </span>
                            </span>
                            <span className="text-[10px] shrink-0">
                              {checked ? '✅ जमा' : 'बाकी'}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>

            {riderHistoryOrders.length === 0 ? (
              <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center space-y-2 shadow-2xs">
                <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
                <p className="font-display font-extrabold text-base text-slate-900">
                  अभी History में कोई पूरा हुआ ऑर्डर नहीं है।
                </p>
              </div>
            ) : (
              riderHistoryOrders.map((order) => {
                const isDeliveredHist = order.status === 'Delivered';
                const isFailedAttempt =
                  !isDeliveredHist &&
                  Boolean(order.lastDeliveryAttemptReason);
                const isCancelledHist = order.status === 'Cancelled';
                const isReturnDone =
                  order.returnRequest?.status === 'Picked Up' ||
                  order.returnRequest?.status === 'Completed';
                const statusBadge = isDeliveredHist
                  ? {
                      text: '✅ डिलीवर हुआ',
                      cls: 'bg-emerald-100 text-emerald-900 border-emerald-300',
                    }
                  : isReturnDone
                    ? {
                        text: '🔄 रिटर्न पिकअप पूरा',
                        cls: 'bg-blue-100 text-blue-900 border-blue-300',
                      }
                    : isCancelledHist
                      ? {
                          text: '❌ रद्द (Cancelled)',
                          cls: 'bg-rose-100 text-rose-900 border-rose-300',
                        }
                      : isFailedAttempt
                        ? {
                            text: `⚠️ विफल: ${order.lastDeliveryAttemptReason}`,
                            cls: 'bg-amber-100 text-amber-950 border-amber-300',
                          }
                        : {
                            text: `📦 ${order.riderArchivedReason || order.status}`,
                            cls: 'bg-slate-100 text-slate-800 border-slate-300',
                          };
                const payLabel =
                  order.paymentMethod === 'COD'
                    ? order.deliveryPaymentCollectionMode === 'UPI / QR'
                      ? 'COD (UPI / QR)'
                      : 'COD Cash'
                    : 'Prepaid UPI';
                const completedStamp = order.riderArchivedAt
                  ? new Date(order.riderArchivedAt).toLocaleString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      hour: '2-digit',
                      minute: '2-digit',
                    })
                  : order.deliveredAt
                    ? new Date(order.deliveredAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : order.updatedAt;
                const riderLabel =
                  order.deliveredByRiderName ||
                  order.returnRequest?.pickedUpByRiderName ||
                  order.assignedDeliveryBoyName ||
                  order.assignedRiderName ||
                  activeRiderName ||
                  '—';
                const riderIdLabel =
                  order.deliveredByRiderId ||
                  order.returnRequest?.pickedUpByRiderId ||
                  order.assignedDeliveryBoyId ||
                  order.assignedRiderId ||
                  activeRiderId ||
                  '';

                return (
                  <article
                    key={`hist-${order.orderId}`}
                    className="rounded-2xl bg-white border border-slate-200 p-3.5 shadow-2xs space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="font-display font-extrabold text-sm text-slate-900">
                          {order.orderId} · {order.customerName}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          🕒 {completedStamp} · 🛵 {riderLabel}
                          {riderIdLabel ? ` (${riderIdLabel})` : ''}
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full border text-[10px] font-extrabold ${statusBadge.cls}`}
                      >
                        {statusBadge.text}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-800">
                        💰 {formatINR(order.grandTotal)} · {payLabel}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-lg ${
                          order.deliveryOtpVerified ||
                          order.returnRequest?.pickupOtpVerified
                            ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {order.deliveryOtpVerified ||
                        order.returnRequest?.pickupOtpVerified
                          ? '🔐 OTP Verified'
                          : 'OTP नहीं / N/A'}
                      </span>
                      {isDeliveredHist &&
                        order.paymentMethod === 'COD' &&
                        order.deliveryPaymentCollectionMode !== 'UPI / QR' && (
                          <span
                            className={`px-2 py-0.5 rounded-lg ${
                              order.codCashSettled
                                ? 'bg-emerald-700 text-white'
                                : 'bg-amber-200 text-amber-950'
                            }`}
                          >
                            {order.codCashSettled
                              ? '✅ नकद जमा (Settled)'
                              : '💵 ओनर को जमा बाकी'}
                          </span>
                        )}
                    </div>
                    {order.lastDeliveryAttemptPhotoUrl && (
                      <div className="pt-1 flex items-center gap-2">
                        <img
                          src={order.lastDeliveryAttemptPhotoUrl}
                          alt="प्रयास विफल सबूत"
                          className="w-12 h-12 rounded-lg object-cover border border-amber-300"
                          loading="lazy"
                        />
                        <span className="text-[10px] font-bold text-amber-900">
                          📷 सबूत फ़ोटो सुरक्षित
                        </span>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        ) : displayedOrders.length === 0 ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center space-y-2 shadow-2xs">
            <ShieldCheck className="w-10 h-10 text-emerald-500 mx-auto" />
            <p className="font-display font-extrabold text-base text-slate-900">
              अभी कोई पेंडिंग डिलीवरी नहीं है!
            </p>
            <p className="text-xs text-slate-500">
              जैसे ही नया ऑर्डर पैक या Out for Delivery होगा, वह अपने आप यहाँ लाइव दिख जाएगा।
            </p>
          </div>
        ) : (
          <div className="space-y-3.5">
            {displayedOrders.map((order) => {
              const isGpsOnForThis = trackingOrderId === order.orderId;
              const isBusy = updatingOrderId === order.orderId;
              const isDelivered = order.status === 'Delivered';
              const isOutForDelivery = order.status === 'Out for Delivery';

              const fullAddress = [
                order.address,
                order.landmark ? `Near ${order.landmark}` : '',
                order.cityState,
                order.pincode,
              ]
                .filter(Boolean)
                .join(', ');

              // Direct Google Maps Navigation to exact Customer GPS coordinates if available, else full address
              const hasCustomerGps =
                typeof order.customerLat === 'number' &&
                typeof order.customerLng === 'number' &&
                Number.isFinite(order.customerLat) &&
                Number.isFinite(order.customerLng);

              const mapsDestination = hasCustomerGps
                ? `${order.customerLat},${order.customerLng}`
                : `${fullAddress}, India`;

              const googleMapsNavUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                mapsDestination
              )}`;

              return (
                <article
                  key={order.orderId}
                  className={`rounded-2xl bg-white border-2 p-4 space-y-3 shadow-xs ${
                    isGpsOnForThis
                      ? 'border-emerald-500 ring-2 ring-emerald-100'
                      : isOutForDelivery
                        ? 'border-blue-300'
                        : isDelivered
                          ? 'border-emerald-200 bg-emerald-50/25'
                          : 'border-slate-200'
                  }`}
                >
                  {/* Top Row: Bill ID + Status + Payment Badge */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-display font-extrabold text-base sm:text-lg text-slate-900 tabular-nums">
                          {order.orderId}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-extrabold ${
                            isDelivered
                              ? 'bg-emerald-600 text-white'
                              : isOutForDelivery
                                ? 'bg-blue-600 text-white'
                                : 'bg-amber-100 text-amber-900 border border-amber-200'
                          }`}
                        >
                          {isGpsOnForThis ? '● GPS लाइव' : order.status}
                        </span>
                        {(order.assignedDeliveryBoyName ||
                          order.assignedRiderName) && (
                          <span
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-extrabold ${
                              order.deliveryStatus === 'Transfer Requested'
                                ? 'bg-amber-100 border-amber-300 text-amber-950'
                                : order.deliveryStatus === 'Confirmed'
                                  ? 'bg-emerald-100 border-emerald-300 text-emerald-900'
                                  : 'bg-indigo-50 border-indigo-200 text-indigo-900'
                            }`}
                          >
                            {isAssignedToMe(
                              order.assignedDeliveryBoyId ||
                                order.assignedRiderId,
                              order.assignedDeliveryBoyName ||
                                order.assignedRiderName
                            )
                              ? '🎯 आपका ऑर्डर'
                              : `🛵 ${
                                  order.assignedDeliveryBoyName ||
                                  order.assignedRiderName
                                }`}{' '}
                            · {order.deliveryStatus || 'Assigned'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        🕒 {order.createdAt}
                      </p>
                    </div>

                    {/* Single Verified COD vs Prepaid Payment Badge */}
                    <div
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 tabular-nums ${
                        order.paymentMethod === 'COD'
                          ? 'bg-amber-100 text-amber-950 border border-amber-300'
                          : 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                      }`}
                    >
                      <Banknote className="w-4 h-4 shrink-0" />
                      <span>
                        {order.paymentMethod === 'COD'
                          ? `COD ${formatINR(
                              getVerifiedOrderCollectibleTotal(order).collectibleAmount
                            )} लेना है`
                          : `Prepaid (UPI) ✅ ₹0`}
                      </span>
                    </div>
                  </div>

                  {/* Delivery Countdown Timer (if set by Owner) */}
                  {order.deliveryTargetTimestamp && !isDelivered && (
                    <DeliveryCountdownTimer
                      targetTimestamp={order.deliveryTargetTimestamp}
                      durationLabel={order.deliveryDurationLabel}
                      status={order.status}
                    />
                  )}

                  {/* Customer Info & Compact Non-Overlapping Call/OTP Quick Bar (Number Masked) */}
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="font-display font-extrabold text-sm sm:text-base text-slate-900 truncate">
                          {stripCopyLabel(order.customerName)}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-xs font-mono font-bold text-slate-600 tabular-nums">
                            {maskIndianMobile(order.customerMobile)}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                            🔒 नंबर सुरक्षित
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveCallOrder(order)}
                          className="min-h-[36px] px-2.5 rounded-xl bg-gradient-to-r from-[#059669] to-[#0D9488] hover:opacity-95 text-white text-[11px] font-extrabold inline-flex items-center gap-1 shadow-2xs cursor-pointer touch-manipulation"
                        >
                          <PhoneCall className="w-3.5 h-3.5 shrink-0" />
                          <span>कॉल</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const el = document.getElementById(
                              `card-delivery-otp-${order.orderId}`
                            );
                            el?.scrollIntoView({
                              behavior: 'smooth',
                              block: 'center',
                            });
                            el?.focus();
                          }}
                          className="min-h-[36px] px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1 shadow-2xs cursor-pointer touch-manipulation"
                        >
                          <KeyRound className="w-3.5 h-3.5 shrink-0" />
                          <span>OTP</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex items-start gap-2 text-xs sm:text-sm text-slate-800 pt-1.5 border-t border-slate-200/80">
                      <MapPin className="w-4 h-4 text-[#FB641B] shrink-0 mt-0.5" />
                      <p className="leading-relaxed font-medium break-words">
                        {normalizeAddressText(order.address)}
                        {order.landmark ? (
                          <span className="font-bold text-slate-900">
                            {' '}
                            (Near {normalizeAddressText(order.landmark)})
                          </span>
                        ) : null}
                        , {normalizeAddressText(order.cityState)} —{' '}
                        <strong>{order.pincode}</strong>
                      </p>
                    </div>
                  </div>

                  {/* Previous Delivery Attempt Failed Badge (if any) */}
                  {!isDelivered && order.lastDeliveryAttemptReason && (
                    <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <div>
                        <p>
                          पिछली कोशिश असफल ({order.deliveryAttemptFailedCount || 1} बार):{' '}
                          <span className="underline">
                            {order.lastDeliveryAttemptReason}
                          </span>
                        </p>
                        {order.lastDeliveryAttemptAt && (
                          <p className="text-[11px] font-medium text-amber-800 mt-0.5">
                            समय: {order.lastDeliveryAttemptAt}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Multi-Vendor Seller Pickup Shop Info & Ready Status */}
                  {(() => {
                    const pickupShopsMap = new Map<
                      string,
                      {
                        sellerId: string;
                        shopName: string;
                        shopAddress?: string;
                        ready: boolean;
                        readyAt?: string;
                      }
                    >();
                    for (const item of order.items || []) {
                      if (item.sellerId && item.sellerShopName) {
                        const readyInfo = order.sellerPickupReady?.[item.sellerId];
                        if (!pickupShopsMap.has(item.sellerId)) {
                          pickupShopsMap.set(item.sellerId, {
                            sellerId: item.sellerId,
                            shopName: item.sellerShopName,
                            shopAddress:
                              readyInfo?.shopAddress || item.sellerShopAddress,
                            ready: Boolean(readyInfo?.ready),
                            readyAt: readyInfo?.readyAt,
                          });
                        }
                      }
                    }
                    const pickupShops = Array.from(pickupShopsMap.values());
                    if (pickupShops.length === 0) return null;
                    return (
                      <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-200 space-y-1.5">
                        <p className="text-[11px] font-extrabold text-teal-950">
                          🏪 दुकानदार पिकअप जानकारी (Seller Pickup):
                        </p>
                        {pickupShops.map((shop) => (
                          <div
                            key={shop.sellerId}
                            className="flex flex-wrap items-center justify-between gap-1.5 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-extrabold text-teal-950 truncate">
                                {shop.shopName}
                              </p>
                              {shop.shopAddress && (
                                <p className="text-[11px] text-teal-800 truncate">
                                  📍 {shop.shopAddress}
                                </p>
                              )}
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                                shop.ready
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-amber-100 text-amber-900 border border-amber-300'
                              }`}
                            >
                              {shop.ready
                                ? `📦 पैक तैयार (Packed · ${shop.readyAt || 'Ready'})`
                                : '⏳ दुकान पर पैकिंग जारी'}
                            </span>
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  {/* Visual Parcel Items Cards (Full Name + 60x60 Thumbnail + Qty + Exact Rate + Total Summary) */}
                  <div className="p-2.5 sm:p-3 rounded-xl bg-slate-50/90 border border-slate-200 space-y-2">
                    <p className="text-[11px] font-extrabold text-slate-700 inline-flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-[#1D4ED8]" />
                      <span>पार्सल आइटम ({order.items.length}):</span>
                    </p>
                    <div className="space-y-2">
                      {order.items.map((item) => {
                        const thumbUrl = resolveItemPhoto(item);
                        const itemRate =
                          Number(item.unitPrice) ||
                          Math.round(
                            (Number(item.lineTotal) || 0) /
                              Math.max(1, item.quantity || 1)
                          );
                        const itemLineTotal =
                          Number(item.lineTotal) ||
                          itemRate * Math.max(1, item.quantity || 1);
                        return (
                          <div
                            key={item.id}
                            className="flex items-start gap-2.5 p-2 rounded-xl bg-white border border-slate-200 shadow-2xs"
                          >
                            <div className="w-[60px] h-[60px] shrink-0 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center">
                              {thumbUrl ? (
                                <img
                                  src={thumbUrl}
                                  alt={item.title}
                                  className="w-full h-full object-cover"
                                  loading="lazy"
                                  decoding="async"
                                />
                              ) : (
                                <Package className="w-6 h-6 text-[#1D4ED8]" />
                              )}
                            </div>
                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="text-xs sm:text-[13px] font-extrabold text-slate-900 leading-snug break-words">
                                {stripCopyLabel(item.title)}
                              </p>
                              {(item.selectedColor ||
                                item.selectedSize ||
                                item.sellerShopName) && (
                                <p className="text-[11px] font-semibold text-slate-500 leading-snug">
                                  {item.selectedColor
                                    ? `${item.selectedColor}`
                                    : ''}
                                  {item.selectedSize
                                    ? `${item.selectedColor ? ' · ' : ''}Size: ${item.selectedSize}`
                                    : ''}
                                  {item.sellerShopName
                                    ? `${item.selectedColor || item.selectedSize ? ' · ' : ''}🏪 ${item.sellerShopName}`
                                    : ''}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-blue-900 text-[11px] font-extrabold tabular-nums">
                                  Qty: {item.quantity}
                                </span>
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-black tabular-nums">
                                  {item.quantity > 1
                                    ? `${formatINR(itemRate)} × ${item.quantity} = ${formatINR(itemLineTotal)}`
                                    : formatINR(itemRate)}
                                </span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div
                      className={`px-3 py-2 rounded-xl border text-xs sm:text-[13px] font-black flex items-center justify-between gap-2 tabular-nums ${
                        order.paymentMethod === 'COD'
                          ? 'bg-amber-50 border-amber-300 text-amber-950'
                          : 'bg-emerald-50 border-emerald-300 text-emerald-950'
                      }`}
                    >
                      {(() => {
                        const vt = getVerifiedOrderCollectibleTotal(order);
                        return (
                          <span>
                            कुल वसूली (Verified Total):{' '}
                            {order.paymentMethod === 'COD'
                              ? `${formatINR(vt.collectibleAmount)} COD लेना है`
                              : 'Prepaid ₹0 (Paid)'}
                          </span>
                        );
                      })()}
                    </div>
                  </div>

                  {/* 1-Tap Google Maps Navigation */}
                  <a
                    href={googleMapsNavUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[48px] px-4 rounded-xl bg-[#FB641B] hover:bg-[#EA580C] text-white font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-xs transition-colors"
                  >
                    <Navigation className="w-4 h-4 shrink-0" />
                    <span>📍 Google Maps रास्ता (Navigate)</span>
                    {hasCustomerGps && (
                      <span className="px-1.5 py-0.5 rounded bg-white/20 text-[10px] font-bold">
                        GPS Pin
                      </span>
                    )}
                    <ExternalLink className="w-3.5 h-3.5 opacity-90 shrink-0" />
                  </a>

                  {/* Per-Card Automatic AI Delivery Guard + 4-Step Delivery Workflow */}
                  {!isDelivered && (
                    <div className="space-y-2.5 pt-1">
                      {(() => {
                        const isReached = Boolean(order.reachedCustomerAt);
                        const isOtpMismatch = Boolean(
                          otpMismatchByOrder[order.orderId]
                        );
                        const guardAdvice = getAutoDeliveryGuardAdvice(order, {
                          otpMismatch: isOtpMismatch,
                          isDoorstepOrModal:
                            confirmDeliverModalOrder?.orderId === order.orderId,
                        });
                        const otpVal = otpInputByOrder[order.orderId] || '';
                        const otpErr = otpErrorByOrder[order.orderId] || '';
                        const isCodOrder = order.paymentMethod === 'COD';
                        const selectedPayMode =
                          paymentChoiceByOrder[order.orderId] ||
                          (isCodOrder ? undefined : 'Prepaid');
                        const showInlineStep3 = isOutForDelivery || isReached;

                        return (
                          <>
                            {/* Automatic Per-Order Delivery Guide Bar */}
                            <DeliveryAiGuardBar
                              compact
                              title="डिलीवरी गाइड"
                              badgeText={guardAdvice.badgeText}
                              messageHindi={guardAdvice.messageHindi}
                              tone={guardAdvice.tone}
                              onSpeak={() =>
                                speakField(
                                  `card-guard-${order.orderId}`,
                                  guardAdvice.voiceText,
                                  true
                                )
                              }
                              onOpenAskAi={() => {
                                setAiGuardModalOrder(order);
                                setIsAiGuardChatOpen(true);
                              }}
                            />

                            {/* Order Quick Confirm & Transfer Controls */}
                            {(() => {
                              const ordTransferKey = `order:${order.orderId}`;
                              const isOrdTransferOpen =
                                transferOpenKey === ordTransferKey;
                              const otherRiders = availableRiders.filter(
                                (r) => r.active && r.id !== activeRiderId
                              );
                              return (
                                <div className="space-y-2">
                                  <div className="grid grid-cols-2 gap-2">
                                    <button
                                      type="button"
                                      disabled={
                                        isBusy ||
                                        order.deliveryStatus === 'Confirmed'
                                      }
                                      onClick={() =>
                                        void handleConfirmOrderAssignment(order)
                                      }
                                      className={`min-h-[42px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation ${
                                        order.deliveryStatus === 'Confirmed'
                                          ? 'bg-emerald-50 text-emerald-800 border-2 border-emerald-400 cursor-default'
                                          : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                                      }`}
                                    >
                                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                                      <span>
                                        {order.deliveryStatus === 'Confirmed'
                                          ? '✅ स्वीकृत (Confirmed)'
                                          : 'ऑर्डर स्वीकार करें (Accept)'}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        setTransferOpenKey((cur) =>
                                          cur === ordTransferKey
                                            ? null
                                            : ordTransferKey
                                        )
                                      }
                                      className="min-h-[42px] px-3 rounded-xl bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                                    >
                                      <ArrowLeftRight className="w-4 h-4 shrink-0" />
                                      <span>अन्य राइडर को भेजें (Transfer)</span>
                                    </button>
                                  </div>

                                  {isOrdTransferOpen && (
                                    <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                                      {otherRiders.length > 0 && (
                                        <select
                                          value={
                                            transferTargetRiderId[
                                              ordTransferKey
                                            ] || ''
                                          }
                                          onChange={(e) =>
                                            setTransferTargetRiderId(
                                              (prev) => ({
                                                ...prev,
                                                [ordTransferKey]:
                                                  e.target.value,
                                              })
                                            )
                                          }
                                          className="w-full h-10 px-3 rounded-lg bg-white border border-amber-300 text-xs font-bold text-slate-900"
                                        >
                                          <option value="">
                                            -- एडमिन को ट्रांसफर अनुरोध भेजें --
                                          </option>
                                          {otherRiders.map((r) => (
                                            <option key={r.id} value={r.id}>
                                              🛵 {r.name} ({r.mobileMasked})
                                            </option>
                                          ))}
                                        </select>
                                      )}
                                      <input
                                        type="text"
                                        value={
                                          transferReasonDraft[ordTransferKey] ||
                                          ''
                                        }
                                        onChange={(e) =>
                                          setTransferReasonDraft((prev) => ({
                                            ...prev,
                                            [ordTransferKey]: e.target.value,
                                          }))
                                        }
                                        placeholder="वैकल्पिक कारण लिखें..."
                                        className="w-full h-10 px-3 rounded-lg bg-white border border-amber-300 text-xs font-semibold text-slate-900"
                                      />
                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          disabled={isBusy}
                                          onClick={() =>
                                            void handleTransferOrderAssignment(
                                              order
                                            )
                                          }
                                          className="flex-1 min-h-[38px] px-3 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold cursor-pointer"
                                        >
                                          {transferTargetRiderId[ordTransferKey]
                                            ? '✅ राइडर को ट्रांसफर करें'
                                            : '📩 एडमिन को ट्रांसफर भेजें'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setTransferOpenKey(null)
                                          }
                                          className="min-h-[38px] px-3 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                                        >
                                          रद्द करें
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              );
                            })()}

                            {/* Live GPS Rider Tracking Toggle */}
                            <button
                              type="button"
                              onClick={() => void handleToggleLiveGps(order)}
                              className={`w-full min-h-[46px] px-4 rounded-xl font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation transition-all ${
                                isGpsOnForThis
                                  ? 'bg-red-600 hover:bg-red-700 text-white'
                                  : 'bg-gradient-to-r from-[#1D4ED8] to-[#0F766E] hover:opacity-95 text-white'
                              }`}
                            >
                              {isGpsOnForThis ? (
                                <>
                                  <Square className="w-4 h-4 fill-current shrink-0" />
                                  <span>
                                    ⏹️ लाइव लोकेशन बंद करें (Stop Delivery GPS)
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Radio className="w-4 h-4 text-[#FFE500] shrink-0" />
                                  <span>
                                    📍 लाइव लोकेशन चालू करें (Start Delivery GPS)
                                  </span>
                                </>
                              )}
                            </button>

                            {/* 4-Step Visual Progress Chips */}
                            <div className="grid grid-cols-4 gap-1 text-[10px] font-extrabold text-center pt-0.5">
                              <div
                                className={`py-1.5 px-1 rounded-lg border ${
                                  isOutForDelivery || isReached
                                    ? 'bg-blue-600 text-white border-blue-700'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                1. रास्ते में
                              </div>
                              <div
                                className={`py-1.5 px-1 rounded-lg border ${
                                  isReached
                                    ? 'bg-teal-600 text-white border-teal-700'
                                    : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                2. पहुँच गए
                              </div>
                              <div
                                className={`py-1.5 px-1 rounded-lg border ${
                                  otpVal.length === 4 && selectedPayMode
                                    ? 'bg-indigo-600 text-white border-indigo-700'
                                    : showInlineStep3
                                      ? 'bg-amber-100 text-amber-950 border-amber-300'
                                      : 'bg-slate-100 text-slate-600 border-slate-200'
                                }`}
                              >
                                3. पेमेंट+OTP
                              </div>
                              <div className="py-1.5 px-1 rounded-lg border bg-slate-100 text-slate-600 border-slate-200">
                                4. डिलीवर्ड
                              </div>
                            </div>

                            {/* Step 1 & Step 2 Buttons */}
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <button
                                type="button"
                                disabled={isBusy || isOutForDelivery}
                                onClick={() =>
                                  void handleMarkOutForDelivery(order)
                                }
                                className={`min-h-[46px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation ${
                                  isOutForDelivery
                                    ? 'bg-blue-50 text-blue-800 border-2 border-blue-300 cursor-default'
                                    : 'bg-blue-600 hover:bg-blue-700 text-white shadow-2xs'
                                }`}
                              >
                                <Truck className="w-4 h-4 shrink-0" />
                                <span>
                                  {isOutForDelivery
                                    ? '✅ Step 1: रास्ते में है (Out for Delivery)'
                                    : 'Step 1: रास्ते में है (Out for Delivery)'}
                                </span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy || isReached || !isOutForDelivery}
                                onClick={() =>
                                  void handleMarkReachedCustomer(order)
                                }
                                className={`min-h-[46px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation ${
                                  isReached
                                    ? 'bg-teal-50 text-teal-900 border-2 border-teal-400 cursor-default'
                                    : !isOutForDelivery
                                      ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                      : 'bg-teal-600 hover:bg-teal-700 text-white shadow-2xs'
                                }`}
                              >
                                <MapPin className="w-4 h-4 shrink-0" />
                                <span>
                                  {isReached
                                    ? `✅ Step 2: मैं पहुँच गया (${order.reachedCustomerAt})`
                                    : !isOutForDelivery
                                      ? '🔒 Step 2: पहले Step 1 पूरा करें'
                                      : 'Step 2: मैं पहुँच गया (Reached Customer)'}
                                </span>
                              </button>
                            </div>

                            {/* Step 3 & Step 4: Payment Collection + Mandatory 4-Digit OTP Box RIGHT ON THE CARD */}
                            <div className="p-3.5 rounded-2xl bg-emerald-50/90 border-2 border-emerald-400 space-y-3">
                              {/* Payment Mode Selection */}
                              <div className="space-y-1.5">
                                <p className="text-xs font-extrabold text-emerald-950 flex items-center justify-between gap-2">
                                  <span>
                                    Step 3: पेमेंट चुनें (
                                    {isCodOrder
                                      ? `${formatINR(
                                          getVerifiedOrderCollectibleTotal(order)
                                            .collectibleAmount
                                        )} लेना है`
                                      : 'Prepaid ₹0'}
                                    )
                                  </span>
                                  {selectedPayMode && (
                                    <span className="px-2 py-0.5 rounded-md bg-emerald-700 text-white text-[10px] font-extrabold">
                                      {selectedPayMode}
                                    </span>
                                  )}
                                </p>

                                {isCodOrder ? (
                                  <div className="grid grid-cols-2 gap-2">
                                      <button
                                        type="button"
                                        disabled={!isReached}
                                        onClick={() => {
                                          setPaymentChoiceByOrder((prev) => ({
                                            ...prev,
                                            [order.orderId]: 'COD Cash',
                                          }));
                                          setOtpErrorByOrder((prev) => ({
                                            ...prev,
                                            [order.orderId]: '',
                                          }));
                                        }}
                                        className={`min-h-[42px] px-2.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 touch-manipulation border-2 transition-all ${
                                          !isReached
                                            ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                            : selectedPayMode === 'COD Cash'
                                              ? 'bg-emerald-600 text-white border-emerald-800 shadow-xs cursor-pointer'
                                              : 'bg-white text-slate-800 border-slate-300 hover:border-emerald-400 cursor-pointer'
                                        }`}
                                      >
                                        <Banknote className="w-4 h-4 shrink-0" />
                                        <span>💵 COD Cash मिला</span>
                                      </button>
                                      <button
                                        type="button"
                                        disabled={!isReached}
                                        onClick={() => {
                                          setPaymentChoiceByOrder((prev) => ({
                                            ...prev,
                                            [order.orderId]: 'UPI / QR',
                                          }));
                                          setOtpErrorByOrder((prev) => ({
                                            ...prev,
                                            [order.orderId]: '',
                                          }));
                                        }}
                                        className={`min-h-[42px] px-2.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 touch-manipulation border-2 transition-all ${
                                          !isReached
                                            ? 'bg-slate-100 text-slate-400 border-slate-200 cursor-not-allowed'
                                            : selectedPayMode === 'UPI / QR'
                                              ? 'bg-indigo-600 text-white border-indigo-800 shadow-xs cursor-pointer'
                                              : 'bg-white text-slate-800 border-slate-300 hover:border-indigo-400 cursor-pointer'
                                        }`}
                                      >
                                        <QrCode className="w-4 h-4 shrink-0" />
                                        <span>📱 UPI-QR से मिला</span>
                                      </button>
                                    </div>
                                ) : (
                                  <div className="px-3 py-2 rounded-xl bg-white border border-emerald-300 text-xs font-extrabold text-emerald-900 flex items-center gap-2">
                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                    <span>
                                      ✅ Prepaid (ऑनलाइन UPI भुगतान पहले से पूरा — ₹0 लेना है)
                                    </span>
                                  </div>
                                )}

                                {isCodOrder &&
                                  selectedPayMode === 'UPI / QR' && (
                                    <div className="p-2.5 rounded-xl bg-indigo-50 border border-indigo-300 text-[11px] font-bold text-indigo-950 flex items-center justify-between gap-2">
                                      <span className="inline-flex items-center gap-1.5">
                                        <Smartphone className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                                        <span>
                                          ग्राहक को स्टोर UPI ID पर{' '}
                                          {formatINR(
                                            getVerifiedOrderCollectibleTotal(order)
                                              .collectibleAmount
                                          )}{' '}
                                          स्कैन/पे करने दें:{' '}
                                          <strong className="font-mono">
                                            {storeSettings.upiId ||
                                              'Store UPI QR'}
                                          </strong>
                                        </span>
                                      </span>
                                    </div>
                                  )}
                              </div>

                              {/* Parcel Photo & Rate Verification Strip right above 4-Digit OTP Box */}
                              {(() => {
                                const leadItem = order.items[0];
                                const leadThumb = leadItem
                                  ? resolveItemPhoto(leadItem)
                                  : '';
                                const extraCount = Math.max(
                                  0,
                                  order.items.length - 1
                                );
                                return (
                                  <div className="p-2.5 rounded-xl bg-white border-2 border-amber-300 shadow-2xs flex items-center gap-2.5">
                                    <div className="w-11 h-11 shrink-0 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 flex items-center justify-center">
                                      {leadThumb ? (
                                        <img
                                          src={leadThumb}
                                          alt={leadItem?.title || 'Parcel item'}
                                          className="w-full h-full object-cover"
                                          loading="lazy"
                                          decoding="async"
                                        />
                                      ) : (
                                        <Package className="w-5 h-5 text-[#1D4ED8]" />
                                      )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                      <p className="text-[10px] font-extrabold uppercase tracking-wide text-amber-800">
                                        हैंडओवर पार्सल और रेट जांचें
                                      </p>
                                      <p className="text-xs font-extrabold text-slate-900 leading-snug break-words">
                                        {leadItem
                                          ? `${leadItem.quantity}× ${leadItem.title}`
                                          : `ऑर्डर ${order.orderId}`}
                                        {extraCount > 0
                                          ? ` (+${extraCount} और आइटम)`
                                          : ''}
                                      </p>
                                    </div>
                                    <div
                                      className={`shrink-0 px-2.5 py-1.5 rounded-lg text-right font-black text-xs tabular-nums ${
                                        isCodOrder
                                          ? 'bg-amber-100 text-amber-950 border border-amber-300'
                                          : 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                                      }`}
                                    >
                                      {isCodOrder
                                        ? `${formatINR(
                                            getVerifiedOrderCollectibleTotal(order)
                                              .collectibleAmount
                                          )} COD`
                                        : 'Prepaid ₹0'}
                                    </div>
                                  </div>
                                );
                              })()}

                              {/* Mandatory 4-Digit Customer Delivery OTP Box RIGHT ON THE CARD */}
                              <div className="p-3 rounded-xl bg-white border border-emerald-300 space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                  <label
                                    htmlFor={`card-delivery-otp-${order.orderId}`}
                                    className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5"
                                  >
                                    <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
                                    <span>ग्राहक का 4-अंकों का OTP डालें</span>
                                  </label>
                                  <FieldVoiceButton
                                    fieldKey={`card-delivery-otp-${order.orderId}`}
                                    tone="blue"
                                    text="ग्राहक के माय ऑर्डर्स में दिख रहा 4 अंकों का डिलीवरी ओ टी पी पूछकर इस बॉक्स में लिखें।"
                                  />
                                </div>
                                <input
                                  id={`card-delivery-otp-${order.orderId}`}
                                  type="tel"
                                  inputMode="numeric"
                                  autoComplete="one-time-code"
                                  maxLength={4}
                                  disabled={!isReached || !selectedPayMode}
                                  value={otpVal}
                                  onFocus={() =>
                                    speakField(
                                      `card-delivery-otp-${order.orderId}`,
                                      'ग्राहक का 4 अंकों का डिलीवरी ओ टी पी यहाँ डालें।'
                                    )
                                  }
                                  onChange={(e) => {
                                    const cleaned = e.target.value
                                      .replace(/\D/g, '')
                                      .slice(0, 4);
                                    const expected = String(
                                      order.deliveryOtp || ''
                                    ).trim();
                                    const isWrong4 =
                                      cleaned.length === 4 &&
                                      expected.length === 4 &&
                                      cleaned !== expected;
                                    setOtpInputByOrder((prev) => ({
                                      ...prev,
                                      [order.orderId]: cleaned,
                                    }));
                                    setOtpMismatchByOrder((prev) => ({
                                      ...prev,
                                      [order.orderId]: isWrong4,
                                    }));
                                    setOtpErrorByOrder((prev) => ({
                                      ...prev,
                                      [order.orderId]: isWrong4
                                        ? 'गलत OTP! कृपया ग्राहक से सही OTP पूछें।'
                                        : '',
                                    }));
                                  }}
                                  placeholder="••••"
                                  className={`w-full h-12 px-3 rounded-xl border-2 text-center font-mono font-black text-2xl tracking-[0.45em] focus:bg-white focus:outline-none focus:ring-2 ${
                                    isOtpMismatch
                                      ? 'bg-red-50 border-red-500 text-red-900 focus:ring-red-500'
                                      : 'bg-emerald-50/70 border-emerald-300 text-emerald-950 focus:ring-emerald-600'
                                  }`}
                                />
                                {otpVal.length === 4 &&
                                  Boolean(order.deliveryOtp) &&
                                  otpVal === String(order.deliveryOtp).trim() && (
                                    <p className="text-xs font-extrabold text-emerald-800 bg-emerald-50 border border-emerald-300 rounded-lg px-2.5 py-1.5 text-center">
                                      ✅ OTP सही है — अब पेमेंट चुनकर &quot;डिलीवरी पूरी हुई&quot; दबाएं
                                    </p>
                                  )}
                                {otpErr && (
                                  <p className="text-xs font-extrabold text-red-700 bg-red-50 border border-red-300 rounded-lg px-2.5 py-2 text-center">
                                    ❌ {otpErr}
                                  </p>
                                )}
                              </div>

                              {/* Step 4: Single Locked Confirm Delivered Button (no duplicate Mark Delivered button) */}
                              {(() => {
                                const expectedTrim = String(
                                  order.deliveryOtp || ''
                                ).trim();
                                const isOtpReady =
                                  otpVal.length === 4 &&
                                  (expectedTrim.length !== 4 ||
                                    otpVal === expectedTrim);
                                const canConfirm =
                                  isOutForDelivery &&
                                  isReached &&
                                  Boolean(selectedPayMode) &&
                                  isOtpReady;
                                return (
                                  <button
                                    type="button"
                                    disabled={isBusy || !canConfirm}
                                    onClick={() =>
                                      void handleConfirmDelivered(order)
                                    }
                                    className={`w-full min-h-[48px] px-4 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm touch-manipulation transition-colors ${
                                      canConfirm
                                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer'
                                        : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                                    }`}
                                  >
                                    {isBusy ? (
                                      <Loader2 className="w-4 h-4 animate-spin" />
                                    ) : (
                                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                                    )}
                                    <span>
                                      {!isOutForDelivery
                                        ? '🔒 पहले Step 1 पूरा करें'
                                        : !isReached
                                          ? '🔒 पहले Step 2 पूरा करें'
                                          : !selectedPayMode
                                            ? '🔒 पहले पेमेंट चुनें (COD / UPI-QR)'
                                            : !isOtpReady
                                              ? '🔒 सही 4-अंकों का OTP डालें'
                                              : '✅ Confirm Delivered (डिलीवरी पूरी हुई)'}
                                    </span>
                                  </button>
                                );
                              })()}
                            </div>

                            {/* Fallback: Attempt Failed Reason Selector + Optional Photo Proof */}
                            {attemptFailedOrderId === order.orderId ? (
                              <div className="p-3 rounded-xl bg-amber-50 border-2 border-amber-300 space-y-2.5">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                                    <span>डिलीवरी नहीं होने का कारण चुनें:</span>
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setAttemptFailedOrderId(null)
                                    }
                                    className="text-[11px] font-bold text-slate-600 hover:text-slate-900 cursor-pointer"
                                  >
                                    बंद करें ✕
                                  </button>
                                </div>

                                <div className="flex flex-wrap items-center gap-2">
                                  <label className="min-h-[36px] px-3 rounded-lg bg-white border border-amber-400 text-amber-950 text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer hover:bg-amber-100">
                                    <Camera className="w-3.5 h-3.5 text-amber-700" />
                                    <span>
                                      {attemptFailedPhotoByOrder[order.orderId]
                                        ? '✅ सबूत फ़ोटो जोड़ी गई (बदलें)'
                                        : '📷 फ़ोटो सबूत जोड़ें (वैकल्पिक)'}
                                    </span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      capture="environment"
                                      className="sr-only"
                                      onChange={async (e) => {
                                        const f = e.target.files?.[0];
                                        if (!f) return;
                                        try {
                                          const dataUrl =
                                            await compressFailurePhoto(f);
                                          setAttemptFailedPhotoByOrder(
                                            (prev) => ({
                                              ...prev,
                                              [order.orderId]: dataUrl,
                                            })
                                          );
                                        } catch {
                                          showNotice(
                                            'फ़ोटो पढ़ने में दिक्कत आई — कृपया दोबारा लें।'
                                          );
                                        }
                                      }}
                                    />
                                  </label>
                                  {attemptFailedPhotoByOrder[order.orderId] && (
                                    <img
                                      src={
                                        attemptFailedPhotoByOrder[order.orderId]
                                      }
                                      alt="सबूत"
                                      className="w-10 h-10 rounded-lg object-cover border border-amber-400"
                                    />
                                  )}
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  {DELIVERY_ATTEMPT_REASONS.map((reason) => (
                                    <button
                                      key={reason}
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        void handleRecordAttemptFailed(
                                          order,
                                          reason
                                        )
                                      }
                                      className="min-h-[42px] px-3 py-2 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-amber-950 text-xs font-bold text-left cursor-pointer touch-manipulation"
                                    >
                                      • {reason}
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  setAttemptFailedOrderId(order.orderId)
                                }
                                className="w-full min-h-[44px] px-4 rounded-xl bg-amber-50 hover:bg-amber-100 border-2 border-amber-300 text-amber-950 font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer touch-manipulation transition-colors"
                              >
                                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                                <span>
                                  ⚠️ डिलीवरी नहीं हो सकी (Attempt Failed)
                                </span>
                              </button>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}

                  {isDelivered && (
                    <div className="p-2.5 rounded-xl bg-emerald-100/80 border border-emerald-200 text-xs font-extrabold text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>
                          डिलीवर हो चुका है ({order.updatedAt}) ·{' '}
                          {order.paymentMethod === 'COD'
                            ? order.deliveryPaymentCollectionMode === 'UPI / QR'
                              ? `COD ${formatINR(order.grandTotal)} (UPI-QR से प्राप्त)`
                              : `COD ${formatINR(order.grandTotal)} Cash प्राप्त`
                            : 'Prepaid UPI'}
                          {order.deliveryOtpVerified ? ' · 🔐 OTP Verified' : ''}
                        </span>
                      </span>
                      {order.paymentMethod === 'COD' &&
                        order.deliveryPaymentCollectionMode !== 'UPI / QR' && (
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold ${
                              order.codCashSettled
                                ? 'bg-emerald-700 text-white'
                                : 'bg-amber-200 text-amber-950'
                            }`}
                          >
                            {order.codCashSettled
                              ? '✅ नकद हिसाब जमा (Settled)'
                              : '💵 ओनर को जमा बाकी'}
                          </span>
                        )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>

      {/* Full-Screen Branded WebRTC Voice Call Overlay (2-Step Smart Auto-Fallback) */}
      {activeCallOrder && (
        <BrandedVoiceCallModal
          mode="outgoing"
          callerRole="delivery"
          order={activeCallOrder}
          storeSettings={storeSettings}
          onClose={() => setActiveCallOrder(null)}
        />
      )}

      {/* WhatsApp-Style Top Heads-Up Incoming Call Banner for Delivery Boy */}
      {!activeCallOrder && incomingCustomerCall && !incomingCallAnswered && (
        <IncomingCallHeadsUpBanner
          key={`del-headsup-${incomingCustomerCall.callSessionId}`}
          incomingCall={incomingCustomerCall}
          storeSettings={storeSettings}
          onAnswer={() => {
            answeredIncomingCallRef.current = true;
            setIncomingCallAnswered(true);
          }}
          onDecline={() => {
            const callToDecline = incomingCustomerCall;
            answeredIncomingCallRef.current = false;
            setIncomingCallAnswered(false);
            dismissedIncomingCallRef.current.add(callToDecline.callSessionId);
            setIncomingCustomerCall(null);
            void declineIncomingVoiceCall(callToDecline);
          }}
        />
      )}

      {/* Full-Screen Answered Customer -> Delivery Boy Voice Call */}
      {!activeCallOrder && incomingCustomerCall && incomingCallAnswered && (
        <BrandedVoiceCallModal
          key={incomingCustomerCall.callSessionId}
          mode="incoming"
          autoAnswer
          incomingCall={incomingCustomerCall}
          storeSettings={storeSettings}
          onAnswered={() => {
            answeredIncomingCallRef.current = true;
          }}
          onClose={() => {
            answeredIncomingCallRef.current = false;
            setIncomingCallAnswered(false);
            dismissedIncomingCallRef.current.add(
              incomingCustomerCall.callSessionId
            );
            setIncomingCustomerCall(null);
          }}
        />
      )}

      {/* Delivery OTP & Payment Verification Popup (opened when tapping "डिलीवरी हो गई / Mark Delivered") */}
      {confirmDeliverModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="डिलीवरी OTP सत्यापन"
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setConfirmDeliverModalOrder(null)}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl border-2 border-emerald-400"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 bg-emerald-700 text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-[#FFE500]" />
                <div>
                  <h2 className="font-display font-extrabold text-sm sm:text-base">
                    डिलीवरी OTP व पेमेंट सत्यापन
                  </h2>
                  <p className="text-[11px] text-emerald-100">
                    {confirmDeliverModalOrder.orderId} ·{' '}
                    {confirmDeliverModalOrder.customerName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeliverModalOrder(null)}
                aria-label="बंद करें"
                className="w-8 h-8 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5">
              {(() => {
                const modalOrder =
                  orders.find(
                    (o) => o.orderId === confirmDeliverModalOrder.orderId
                  ) || confirmDeliverModalOrder;
                const modalGuard = getAutoDeliveryGuardAdvice(modalOrder, {
                  otpMismatch: Boolean(otpMismatchByOrder[modalOrder.orderId]),
                  isDoorstepOrModal: true,
                });
                const isCod = modalOrder.paymentMethod === 'COD';
                const chosenPay =
                  paymentChoiceByOrder[modalOrder.orderId] ||
                  (isCod ? undefined : 'Prepaid');
                const modalOtpVal = otpInputByOrder[modalOrder.orderId] || '';
                const modalOtpErr = otpErrorByOrder[modalOrder.orderId] || '';
                const modalBusy = updatingOrderId === modalOrder.orderId;

                return (
                  <>
                    <DeliveryAiGuardBar
                      compact
                      title="डिलीवरी गाइड"
                      badgeText={modalGuard.badgeText}
                      messageHindi={modalGuard.messageHindi}
                      tone={modalGuard.tone}
                      onSpeak={() =>
                        speakField(
                          `modal-guard-${modalOrder.orderId}`,
                          modalGuard.voiceText,
                          true
                        )
                      }
                    />

                    <div className="space-y-1.5">
                      <p className="text-xs font-extrabold text-slate-800">
                        पेमेंट चुनें (
                        {isCod
                          ? `${formatINR(modalOrder.grandTotal)} COD`
                          : 'Prepaid ₹0'}
                        ):
                      </p>
                      {isCod ? (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentChoiceByOrder((prev) => ({
                                ...prev,
                                [modalOrder.orderId]: 'COD Cash',
                              }));
                              setOtpErrorByOrder((prev) => ({
                                ...prev,
                                [modalOrder.orderId]: '',
                              }));
                            }}
                            className={`min-h-[44px] px-2.5 rounded-xl text-xs font-extrabold border-2 cursor-pointer touch-manipulation ${
                              chosenPay === 'COD Cash'
                                ? 'bg-emerald-600 text-white border-emerald-800'
                                : 'bg-slate-50 text-slate-800 border-slate-300'
                            }`}
                          >
                            💵 COD Cash मिला
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPaymentChoiceByOrder((prev) => ({
                                ...prev,
                                [modalOrder.orderId]: 'UPI / QR',
                              }));
                              setOtpErrorByOrder((prev) => ({
                                ...prev,
                                [modalOrder.orderId]: '',
                              }));
                            }}
                            className={`min-h-[44px] px-2.5 rounded-xl text-xs font-extrabold border-2 cursor-pointer touch-manipulation ${
                              chosenPay === 'UPI / QR'
                                ? 'bg-indigo-600 text-white border-indigo-800'
                                : 'bg-slate-50 text-slate-800 border-slate-300'
                            }`}
                          >
                            📱 UPI-QR से मिला
                          </button>
                        </div>
                      ) : (
                        <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-300 text-xs font-extrabold text-emerald-900">
                          ✅ Prepaid (UPI भुगतान पहले से पूरा — ₹0 लेना है)
                        </div>
                      )}
                    </div>

                    {/* Parcel Photo & Rate Verification Strip above Popup OTP Input */}
                    {(() => {
                      const leadItem = modalOrder.items[0];
                      const leadThumb = leadItem
                        ? resolveItemPhoto(leadItem)
                        : '';
                      const extraCount = Math.max(
                        0,
                        modalOrder.items.length - 1
                      );
                      return (
                        <div className="p-2.5 rounded-xl bg-amber-50/90 border border-amber-300 flex items-center gap-2.5">
                          <div className="w-11 h-11 shrink-0 rounded-lg overflow-hidden bg-white border border-amber-200 flex items-center justify-center">
                            {leadThumb ? (
                              <img
                                src={leadThumb}
                                alt={leadItem?.title || 'Parcel item'}
                                className="w-full h-full object-cover"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              <Package className="w-5 h-5 text-[#1D4ED8]" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-[10px] font-extrabold uppercase tracking-wide text-amber-800">
                              पार्सल फोटो व पेमेंट जांचें
                            </p>
                            <p className="text-xs font-extrabold text-slate-900 leading-snug break-words">
                              {leadItem
                                ? `${leadItem.quantity}× ${leadItem.title}`
                                : `ऑर्डर ${modalOrder.orderId}`}
                              {extraCount > 0 ? ` (+${extraCount} और आइटम)` : ''}
                            </p>
                          </div>
                          <div
                            className={`shrink-0 px-2.5 py-1.5 rounded-lg font-black text-xs tabular-nums ${
                              isCod
                                ? 'bg-amber-200 text-amber-950'
                                : 'bg-emerald-100 text-emerald-900'
                            }`}
                          >
                            {isCod
                              ? `${formatINR(modalOrder.grandTotal)} COD`
                              : 'Prepaid ₹0'}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 space-y-2">
                      <label
                        htmlFor={`popup-delivery-otp-${modalOrder.orderId}`}
                        className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5"
                      >
                        <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>ग्राहक का 4-अंकों का OTP डालें</span>
                      </label>
                      <input
                        id={`popup-delivery-otp-${modalOrder.orderId}`}
                        type="tel"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={4}
                        value={modalOtpVal}
                        onChange={(e) => {
                          const cleaned = e.target.value
                            .replace(/\D/g, '')
                            .slice(0, 4);
                          const expected = String(
                            modalOrder.deliveryOtp || ''
                          ).trim();
                          const isWrong4 =
                            cleaned.length === 4 &&
                            expected.length === 4 &&
                            cleaned !== expected;
                          setOtpInputByOrder((prev) => ({
                            ...prev,
                            [modalOrder.orderId]: cleaned,
                          }));
                          setOtpMismatchByOrder((prev) => ({
                            ...prev,
                            [modalOrder.orderId]: isWrong4,
                          }));
                          setOtpErrorByOrder((prev) => ({
                            ...prev,
                            [modalOrder.orderId]: isWrong4
                              ? 'गलत OTP! कृपया ग्राहक से सही OTP पूछें।'
                              : '',
                          }));
                        }}
                        placeholder="••••"
                        className={`w-full h-12 px-3 rounded-xl bg-white border-2 text-center font-mono font-black text-2xl tracking-[0.45em] focus:outline-none focus:ring-2 ${
                          otpMismatchByOrder[modalOrder.orderId]
                            ? 'border-red-500 text-red-900 focus:ring-red-500'
                            : 'border-emerald-400 text-emerald-950 focus:ring-emerald-600'
                        }`}
                      />
                      {modalOtpVal.length === 4 &&
                        Boolean(modalOrder.deliveryOtp) &&
                        modalOtpVal === String(modalOrder.deliveryOtp).trim() && (
                          <p className="text-xs font-extrabold text-emerald-800 bg-white border border-emerald-300 rounded-lg px-2.5 py-1.5 text-center">
                            ✅ OTP सही है — अब &quot;डिलीवरी पूरी हुई&quot; दबाएं
                          </p>
                        )}
                      {modalOtpErr && (
                        <p className="text-xs font-extrabold text-red-700 bg-red-50 border border-red-300 rounded-lg px-2.5 py-2 text-center">
                          ❌ {modalOtpErr}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() => void handleConfirmDelivered(modalOrder)}
                        className="min-h-[48px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                      >
                        {modalBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                        )}
                        <span>डिलीवरी पूरी हुई</span>
                      </button>
                      <button
                        type="button"
                        disabled={modalBusy}
                        onClick={() => setConfirmDeliverModalOrder(null)}
                        className="min-h-[48px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs sm:text-sm font-bold cursor-pointer touch-manipulation"
                      >
                        रद्द करें
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* डिलीवरी गाइड से पूछें (Interactive Hindi Voice & Chat Delivery Assistant) */}
      <DeliveryAiGuardChatModal
        isOpen={isAiGuardChatOpen}
        onClose={() => setIsAiGuardChatOpen(false)}
        activeOrder={aiGuardModalOrder || activeDeliveryOrders[0] || null}
        storeSettings={storeSettings}
        onSpeakHindi={(txt) => speakField('ai-guard-reply', txt, true)}
      />

      {/* Full-Screen Return Photo Inspection Lightbox */}
      {zoomedPickupPhotoUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Inspect Customer Return Photo"
          className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setZoomedPickupPhotoUrl(null)}
        >
          <div
            className="max-w-lg w-full bg-white rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold">
                📸 ग्राहक की वापसी फ़ोटो (Inspect Item &amp; Tag)
              </span>
              <button
                type="button"
                onClick={() => setZoomedPickupPhotoUrl(null)}
                className="w-8 h-8 rounded-lg bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-slate-100 flex items-center justify-center">
              <img
                src={zoomedPickupPhotoUrl}
                alt="Customer Return Proof Full View"
                className="max-h-[72vh] w-auto object-contain rounded-lg"
                loading="lazy"
                decoding="async"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
