import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  FileText,
  History,
  Loader2,
  Mail,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  PackageCheck,
  Pencil,
  PhoneCall,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Star,
  Truck,
  Video,
  Volume2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  getReturnWindowStatus,
  isDeliveredOrderExpired7Days,
  OrderStatus,
  Product,
  ReplacementRequest,
  StoreOrder,
  StoreSettings,
} from '../types';
import { searchOrdersInCloud } from '../utils/firebaseStoreSync';
import { getOrderTotalRefundAmount } from '../utils/walletManager';
import {
  playOrderCancelledFeedback,
  unlockOrderAudio,
} from '../utils/orderSuccessSound';
import { LiveOrderMapCard } from './LiveOrderMapCard';
import { BrandedVoiceCallModal } from './BrandedVoiceCallModal';
import { TestRingtoneButton } from './TestRingtoneButton';
import {
  CustomerReturnSubmission,
  ReturnExchangeModal,
} from './ReturnExchangeModal';
import { CleanProductFallback } from './ProductVisual';
import {
  STANDALONE_LOCAL_ONLY,
  filterOrdersForPankajMegaMart,
  isPankajMegaMartLineItem,
} from '../utils/storeIsolation';

function normalizeMobile10(raw?: string): string {
  const digits = (raw || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

interface BilingualCancelReasonOption {
  id: string;
  hindi: string;
  english: string;
  savedLabel: string;
  isOther?: boolean;
}

const BILINGUAL_CANCEL_REASONS: BilingualCancelReasonOption[] = [
  {
    id: 'mistake',
    hindi: 'गलती से ऑर्डर हो गया',
    english: 'Ordered by mistake',
    savedLabel: 'गलती से ऑर्डर हो गया (Ordered by mistake)',
  },
  {
    id: 'wrong-variant',
    hindi: 'गलत साइज़ या रंग चुन लिया',
    english: 'Selected wrong size or color',
    savedLabel: 'गलत साइज़ या रंग चुन लिया (Selected wrong size or color)',
  },
  {
    id: 'change-contact',
    hindi: 'पता या मोबाइल नंबर बदलना है',
    english: 'Need to change address or mobile number',
    savedLabel:
      'पता या मोबाइल नंबर बदलना है (Need to change address or mobile number)',
  },
  {
    id: 'different-item',
    hindi: 'दूसरा सामान या डिज़ाइन मंगवाना है',
    english: 'Want to order a different item/design',
    savedLabel:
      'दूसरा सामान या डिज़ाइन मंगवाना है (Want to order a different item/design)',
  },
  {
    id: 'nobody-home',
    hindi: 'अभी घर पर कोई लेने वाला नहीं है',
    english: 'Nobody is available at home to receive',
    savedLabel:
      'अभी घर पर कोई लेने वाला नहीं है (Nobody is available at home to receive)',
  },
  {
    id: 'delivery-slow',
    hindi: 'डिलीवरी में ज़्यादा समय लग रहा है',
    english: 'Delivery is taking too long',
    savedLabel:
      'डिलीवरी में ज़्यादा समय लग रहा है (Delivery is taking too long)',
  },
  {
    id: 'other',
    hindi: 'अन्य कारण (खुद लिखें)',
    english: 'Other reason',
    savedLabel: 'अन्य कारण (Other reason)',
    isOther: true,
  },
];

function getStepIndexForStatus(status: OrderStatus): number {
  if (status === 'Order Placed') return 0;
  if (status === 'Packed') return 1;
  if (status === 'Shipped' || status === 'Out for Delivery') return 2;
  if (status === 'Delivered') return 3;
  return -1;
}

function getDisplayStatusLabel(status: OrderStatus): string {
  if (status === 'Order Placed') return 'Order Confirmed';
  if (status === 'Packed') return 'Packed & Ready';
  if (status === 'Shipped') return 'Out for Delivery';
  return status;
}

function getEstimatedDeliveryText(
  order: StoreOrder,
  storeSettings: StoreSettings
): string {
  if (order.status === 'Cancelled') return 'Order Cancelled';
  if (order.status === 'Refund Initiated') {
    return order.updatedAt
      ? `Refund Initiated (${order.updatedAt})`
      : 'Refund Initiated — Processing';
  }
  if (order.status === 'Replacement Ordered') {
    return order.updatedAt
      ? `Replacement Ordered (${order.updatedAt})`
      : 'Replacement Ordered — Preparing New Piece';
  }
  if (order.status === 'Delivered') {
    return order.updatedAt ? `Delivered (${order.updatedAt})` : 'Delivered';
  }

  if (order.deliveryTargetTimestamp && order.deliveryTargetTimestamp > 0) {
    const targetStr = new Date(order.deliveryTargetTimestamp).toLocaleString(
      'en-IN',
      {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }
    );
    return order.deliveryDurationLabel
      ? `Target Delivery: ${order.deliveryDurationLabel} (by ${targetStr})`
      : `Target Delivery by ${targetStr}`;
  }

  const matchedPin = (storeSettings.serviceablePincodes || []).find(
    (p) => p.pincode === order.pincode?.trim()
  );
  const rawWindow = matchedPin?.deliveryDays || '3–5 days';
  const nums = rawWindow.match(/\d+/g)?.map(Number) || [3, 5];
  const maxDays = nums.length >= 2 ? Math.max(...nums) : nums[0] || 4;

  const baseTs = order.createdTimestamp || Date.now();
  const estDate = new Date(baseTs + maxDays * 24 * 60 * 60 * 1000);
  const formattedDate = estDate.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
  });

  if (order.status === 'Out for Delivery') {
    return 'Arriving Today (Out for Delivery)';
  }
  return `Est. Delivery: ${rawWindow} (by ${formattedDate})`;
}

export interface OrderAddressUpdatePayload {
  customerName: string;
  customerMobile: string;
  address: string;
  landmark?: string;
  cityState: string;
  pincode: string;
}

interface OrderTrackingModalProps {
  isOpen: boolean;
  initialQuery?: string;
  allOrders: StoreOrder[];
  products: Product[];
  myOrderIds: string[];
  savedCustomerMobiles: string[];
  replacementRequests: ReplacementRequest[];
  storeSettings: StoreSettings;
  onClose: () => void;
  onSaveCustomerMobile: (mobile: string) => void;
  onUpdateOrderAddress: (
    orderId: string,
    updates: OrderAddressUpdatePayload
  ) => void;
  onCancelOrder: (orderId: string, reason: string) => void;
  onSubmitReplacement: (request: ReplacementRequest) => void;
  onSubmitReturnRequest?: (payload: CustomerReturnSubmission) => void;
  onReturnMismatchAlert?: (info: {
    orderId: string;
    reason: string;
    observedHindi: string;
    livePhoto: string;
  }) => void;
  onBuyAgain: (order: StoreOrder) => void;
  onViewInvoice: (order: StoreOrder) => void;
  ratedOrderIds?: string[];
  onOpenRateOrder?: (order: StoreOrder) => void;
  inspectOrderId?: string | null;
  onClearInspectOrderId?: () => void;
  onOpenWallet?: () => void;
}

export const OrderTrackingModal: React.FC<OrderTrackingModalProps> = ({
  isOpen,
  initialQuery = '',
  allOrders,
  products,
  myOrderIds,
  savedCustomerMobiles,
  replacementRequests,
  storeSettings,
  onClose,
  onSaveCustomerMobile,
  onUpdateOrderAddress,
  onCancelOrder,
  onSubmitReplacement,
  onSubmitReturnRequest,
  onReturnMismatchAlert,
  onBuyAgain,
  onViewInvoice,
  ratedOrderIds = [],
  onOpenRateOrder,
  inspectOrderId = null,
  onClearInspectOrderId,
  onOpenWallet,
}) => {
  const [activeTab, setActiveTab] = useState<'history' | 'track'>('history');
  const [queryInput, setQueryInput] = useState(initialQuery);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [cloudResults, setCloudResults] = useState<StoreOrder[]>([]);
  const [cloudHistoryResults, setCloudHistoryResults] = useState<StoreOrder[]>(
    []
  );
  const [isSearching, setIsSearching] = useState(false);
  const [mobileLinkInput, setMobileLinkInput] = useState('');
  const [isSyncingHistory, setIsSyncingHistory] = useState(false);

  // Live Track expanded map (active orders expanded by default)
  const [collapsedLiveTrack, setCollapsedLiveTrack] = useState<
    Record<string, boolean>
  >({});
  const [activeDeliveryCallOrder, setActiveDeliveryCallOrder] =
    useState<StoreOrder | null>(null);

  // Inline Address Edit state (allowed in Order Placed / Order Confirmed stage)
  const [editingAddressOrderId, setEditingAddressOrderId] = useState<
    string | null
  >(null);
  const [editName, setEditName] = useState('');
  const [editMobile, setEditMobile] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editLandmark, setEditLandmark] = useState('');
  const [editCityState, setEditCityState] = useState('');
  const [editPincode, setEditPincode] = useState('');
  const [editAddressError, setEditAddressError] = useState<string | null>(null);
  const [addressUpdatedNotice, setAddressUpdatedNotice] = useState<
    string | null
  >(null);

  // Cancellation inline state
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(
    null
  );
  const [selectedCancelReason, setSelectedCancelReason] = useState('');
  const [customCancelReason, setCustomCancelReason] = useState('');
  const [justCancelledOrderId, setJustCancelledOrderId] = useState<
    string | null
  >(null);
  const [cancelConfirmationPopup, setCancelConfirmationPopup] = useState<{
    orderId: string;
    reason: string;
    whatsappUrl: string;
  } | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());

  // Replacement request inline state
  const [replacingOrderId, setReplacingOrderId] = useState<string | null>(null);
  const [replaceItemTitle, setReplaceItemTitle] = useState('');
  const [replaceSize, setReplaceSize] = useState('');
  const [replaceReason, setReplaceReason] = useState('');
  // Fraud-proof 3-Day Return / Exchange modal state
  const [returnModalState, setReturnModalState] = useState<{
    order: StoreOrder;
    hoursRemaining: number;
    triggeredBy?: 'customer' | 'admin_invite' | 'seller_invite';
  } | null>(null);
  const [replaceNotice, setReplaceNotice] = useState<string | null>(null);

  const productPhotoMap = useMemo(() => {
    const map = new Map<string, string>();
    products.forEach((p) => {
      const thumb =
        p.colors?.[0]?.photos?.[0]?.url ||
        p.colors?.[0]?.image ||
        p.image ||
        p.images?.[0];
      if (thumb) map.set(p.id, thumb);
    });
    return map;
  }, [products]);

  useEffect(() => {
    if (!isOpen) {
      setCancellingOrderId(null);
      setSelectedCancelReason('');
      setCustomCancelReason('');
      return;
    }
    if (initialQuery) {
      setQueryInput(initialQuery);
      setSearchedQuery(initialQuery);
      setActiveTab('track');
      void (async () => {
        setIsSearching(true);
        try {
          const remote = await searchOrdersInCloud(initialQuery);
          setCloudResults(remote);
        } finally {
          setIsSearching(false);
        }
      })();
    } else {
      setActiveTab('history');
    }
    setCancellingOrderId(null);
    setSelectedCancelReason('');
    setCustomCancelReason('');
    setJustCancelledOrderId(null);
    setEditingAddressOrderId(null);
    setEditAddressError(null);
    setAddressUpdatedNotice(null);
    setReplacingOrderId(null);
    setReplaceNotice(null);
  }, [isOpen, initialQuery]);

  // Auto-open Live AI Inspection flow if customer opened via ?inspectOrder=ORDER_ID
  useEffect(() => {
    if (!isOpen || !inspectOrderId || !onSubmitReturnRequest) return;
    const combined = [...allOrders, ...cloudResults];
    const target = combined.find(
      (o) => o.orderId.toLowerCase() === inspectOrderId.trim().toLowerCase()
    );
    if (!target || target.returnRequest) return;
    const win = getReturnWindowStatus(target, nowTick);
    const invRole =
      target.liveInspectionInvite?.requestedBy === 'seller'
        ? 'seller_invite'
        : 'admin_invite';
    setReturnModalState({
      order: target,
      hoursRemaining: win.hoursRemaining || 72,
      triggeredBy: target.liveInspectionInvite ? invRole : 'admin_invite',
    });
    onClearInspectOrderId?.();
  }, [
    isOpen,
    inspectOrderId,
    allOrders,
    cloudResults,
    nowTick,
    onSubmitReturnRequest,
    onClearInspectOrderId,
  ]);

  // Auto-fetch cloud orders matching saved customer mobile numbers
  useEffect(() => {
    if (!isOpen || savedCustomerMobiles.length === 0) return;
    let active = true;
    setIsSyncingHistory(true);
    Promise.all(
      savedCustomerMobiles.slice(0, 3).map((mob) => searchOrdersInCloud(mob))
    )
      .then((groups) => {
        if (!active) return;
        const merged = new Map<string, StoreOrder>();
        groups.flat().forEach((o) => merged.set(o.orderId, o));
        setCloudHistoryResults(Array.from(merged.values()));
      })
      .finally(() => {
        if (active) setIsSyncingHistory(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, savedCustomerMobiles]);

  useEffect(() => {
    if (!isOpen) return;
    setNowTick(Date.now());
    const timer = window.setInterval(() => {
      setNowTick(Date.now());
    }, 60_000);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (cancellingOrderId) {
          setCancellingOrderId(null);
          setSelectedCancelReason('');
          setCustomCancelReason('');
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose, cancellingOrderId]);

  const savedMobileSet = useMemo(
    () =>
      new Set(
        savedCustomerMobiles
          .map((m) => normalizeMobile10(m))
          .filter((m) => m.length === 10)
      ),
    [savedCustomerMobiles]
  );

  const myHistoryOrders = useMemo(() => {
    const idSet = new Set(myOrderIds);
    const byId = new Map<string, StoreOrder>();

    cloudHistoryResults.forEach((o) => byId.set(o.orderId, o));
    allOrders.forEach((o) => {
      const mobile10 = normalizeMobile10(o.customerMobile);
      if (
        idSet.has(o.orderId) ||
        (mobile10.length === 10 && savedMobileSet.has(mobile10))
      ) {
        byId.set(o.orderId, o);
      } else if (byId.has(o.orderId)) {
        byId.set(o.orderId, o);
      }
    });

    // Automatically hide/remove completed (Delivered) orders after 7 days (168 hours) from deliveredAt
    return Array.from(byId.values())
      .filter((o) => !isDeliveredOrderExpired7Days(o, nowTick))
      .sort((a, b) => (b.createdTimestamp || 0) - (a.createdTimestamp || 0));
  }, [allOrders, cloudHistoryResults, myOrderIds, savedMobileSet, nowTick]);

  const matchedOrders: StoreOrder[] = useMemo(() => {
    const activeQuery = searchedQuery.trim();
    if (!activeQuery) return [];
    const upper = activeQuery.toUpperCase().replace(/^#/, '');
    const digits = activeQuery.replace(/\D/g, '');
    const byId = new Map<string, StoreOrder>();
    cloudResults.forEach((o) => byId.set(o.orderId, o));
    allOrders.forEach((order) => {
      const idNorm = order.orderId.toUpperCase().replace(/^#/, '');
      const matchesId = idNorm === upper || idNorm.includes(upper);
      const matchesMob =
        digits.length >= 6 &&
        order.customerMobile.replace(/\D/g, '').includes(digits);
      if (matchesId || matchesMob) {
        byId.set(order.orderId, order);
      }
    });
    return Array.from(byId.values()).sort(
      (a, b) => (b.createdTimestamp || 0) - (a.createdTimestamp || 0)
    );
  }, [searchedQuery, cloudResults, allOrders]);

  // All hooks are strictly above this early return
  if (!isOpen) return null;

  const ordersToRender =
    activeTab === 'history' ? myHistoryOrders : matchedOrders;

  const ownerEmail =
    storeSettings.ownerEmail?.trim() || 'pankaj8077113919@gmail.com';
  const rawWaDigits = (
    storeSettings.whatsappNumber ||
    storeSettings.ownerCallNumber ||
    storeSettings.supportPhone ||
    '918077113919'
  ).replace(/\D/g, '');
  const whatsappDigits =
    rawWaDigits.length === 10
      ? `91${rawWaDigits}`
      : rawWaDigits.length >= 11
        ? rawWaDigits
        : '918077113919';
  const shopName = storeSettings.shopName || 'Pankaj Mega Mart';
  const [brokenOrderThumbIds, setBrokenOrderThumbIds] = useState<
    Record<string, boolean>
  >({});

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = queryInput.trim();
    if (!clean) return;
    setSearchedQuery(clean);
    setActiveTab('track');

    const mob10 = normalizeMobile10(clean);
    if (/^\+?\d[\d\s-]{8,}$/.test(clean) && mob10.length === 10) {
      onSaveCustomerMobile(mob10);
    }

    if (STANDALONE_LOCAL_ONLY) {
      setCloudResults([]);
      return;
    }
    setIsSearching(true);
    try {
      const remote = await searchOrdersInCloud(clean);
      setCloudResults(filterOrdersForPankajMegaMart(remote));
    } finally {
      setIsSearching(false);
    }
  };

  const handleLinkMobile = async (e: React.FormEvent) => {
    e.preventDefault();
    const mob10 = normalizeMobile10(mobileLinkInput);
    if (mob10.length !== 10) return;
    onSaveCustomerMobile(mob10);
    setMobileLinkInput('');
    if (STANDALONE_LOCAL_ONLY) return;
    setIsSyncingHistory(true);
    try {
      const remote = await searchOrdersInCloud(mob10);
      const scopedRemote = filterOrdersForPankajMegaMart(remote);
      setCloudHistoryResults((prev) => {
        const merged = new Map<string, StoreOrder>();
        prev.forEach((o) => merged.set(o.orderId, o));
        scopedRemote.forEach((o) => merged.set(o.orderId, o));
        return Array.from(merged.values());
      });
    } finally {
      setIsSyncingHistory(false);
    }
  };

  const handleStartEditAddress = (order: StoreOrder) => {
    if (editingAddressOrderId === order.orderId) {
      setEditingAddressOrderId(null);
      return;
    }
    setEditingAddressOrderId(order.orderId);
    setEditName(order.customerName || '');
    setEditMobile(normalizeMobile10(order.customerMobile));
    setEditAddress(order.address || '');
    setEditLandmark(order.landmark || '');
    setEditCityState(order.cityState || '');
    setEditPincode(order.pincode || '');
    setEditAddressError(null);
    setCancellingOrderId(null);
    setReplacingOrderId(null);
  };

  const handleSaveEditedAddress = (e: React.FormEvent, order: StoreOrder) => {
    e.preventDefault();
    setEditAddressError(null);
    const cleanMobile = normalizeMobile10(editMobile);
    const cleanPin = editPincode.replace(/\D/g, '');
    if (!editName.trim() || !editAddress.trim() || !editCityState.trim()) {
      setEditAddressError('Please fill in Name, Address, and City/State.');
      return;
    }
    if (cleanMobile.length !== 10) {
      setEditAddressError('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (cleanPin.length !== 6) {
      setEditAddressError('Please enter a valid 6-digit pincode.');
      return;
    }

    const payload: OrderAddressUpdatePayload = {
      customerName: editName.trim(),
      customerMobile: cleanMobile,
      address: editAddress.trim(),
      landmark: editLandmark.trim() || undefined,
      cityState: editCityState.trim(),
      pincode: cleanPin,
    };

    onUpdateOrderAddress(order.orderId, payload);
    onSaveCustomerMobile(cleanMobile);

    const applyAddr = (list: StoreOrder[]) =>
      list.map((o) => (o.orderId === order.orderId ? { ...o, ...payload } : o));
    setCloudResults(applyAddr);
    setCloudHistoryResults(applyAddr);

    setEditingAddressOrderId(null);
    setAddressUpdatedNotice(
      `Delivery address updated for ${order.orderId} & synced with store.`
    );
  };

  const closeCancelModal = () => {
    setCancellingOrderId(null);
    setSelectedCancelReason('');
    setCustomCancelReason('');
  };

  const handleConfirmCancel = (order: StoreOrder) => {
    const chosenOption = BILINGUAL_CANCEL_REASONS.find(
      (opt) => opt.id === selectedCancelReason
    );
    if (!chosenOption) return;

    const finalReason = chosenOption.isOther
      ? customCancelReason.trim() || chosenOption.savedLabel
      : chosenOption.savedLabel;

    const nowLabel = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    onCancelOrder(order.orderId, finalReason);

    const applyLocalCancel = (list: StoreOrder[]) =>
      list.map((o) =>
        o.orderId === order.orderId
          ? {
              ...o,
              status: 'Cancelled' as OrderStatus,
              updatedAt: nowLabel,
              cancelledAt: nowLabel,
              cancellationReason: finalReason,
              cancelledBy: 'customer' as const,
            }
          : o
      );
    setCloudResults(applyLocalCancel);
    setCloudHistoryResults(applyLocalCancel);

    setCancellingOrderId(null);
    setSelectedCancelReason('');
    setCustomCancelReason('');
    setJustCancelledOrderId(order.orderId);
  };

  const renderOrderCard = (order: StoreOrder) => {
    const isCancelled = order.status === 'Cancelled';
    const currentStepIndex = getStepIndexForStatus(order.status);
    const canUpdateAddress = order.status === 'Order Placed';
    const canCustomerCancel =
      storeSettings.featureFlags.orderCancellation &&
      (order.status === 'Order Placed' || order.status === 'Packed');
    const isLiveTrackExpanded = !collapsedLiveTrack[order.orderId];

    const estimatedDeliveryText = getEstimatedDeliveryText(
      order,
      storeSettings
    );

    const stageTs = order.stageTimestamps || {};
    const liveStages = [
      {
        title: 'Order Confirmed',
        location: `${shopName} Store`,
        timestamp: stageTs['Order Placed'] || order.createdAt || 'Confirmed',
      },
      {
        title: 'Packed & Ready for Dispatch',
        location: `${shopName} Dispatch Desk`,
        timestamp:
          stageTs['Packed'] ||
          (currentStepIndex === 1 ? order.updatedAt : undefined),
      },
      {
        title: 'Out for Delivery',
        location: `On the way to ${order.cityState || order.address}${
          order.pincode ? ` (${order.pincode})` : ''
        }`,
        timestamp:
          stageTs['Out for Delivery'] ||
          stageTs['Shipped'] ||
          (currentStepIndex === 2 ? order.updatedAt : undefined),
      },
      {
        title: 'Delivered',
        location: `Delivered to ${order.customerName}, ${order.address}`,
        timestamp:
          stageTs['Delivered'] ||
          (currentStepIndex === 3 ? order.updatedAt : undefined),
      },
    ];

    const orderReplacementEnabled =
      order.replacementEligible !== undefined
        ? order.replacementEligible
        : storeSettings.replacementEnabled !== false;
    const orderReplacementDays = Math.max(
      1,
      order.replacementDays || storeSettings.replacementDays || 7
    );
    const orderPolicyLabel =
      order.policySnapshot ||
      (orderReplacementEnabled
        ? (
            storeSettings.replacementLabelTemplate ||
            '{days}-Day Easy Replacement'
          ).replace(/\{days\}/gi, String(orderReplacementDays))
        : storeSettings.noReplacementLabel || 'No Replacement');

    const referenceTs =
      order.status === 'Delivered'
        ? order.deliveredAt || order.createdTimestamp
        : order.createdTimestamp;
    const daysSinceOrder = referenceTs
      ? (nowTick - referenceTs) / (1000 * 60 * 60 * 24)
      : 0;
    const withinReplacementWindow = daysSinceOrder <= orderReplacementDays;
    const returnWindow = getReturnWindowStatus(order, nowTick);
    const canRequestReplacement =
      storeSettings.featureFlags.replacementRequests &&
      orderReplacementEnabled &&
      !isCancelled &&
      order.status !== 'Delivered' &&
      withinReplacementWindow;

    const orderRepRequests = replacementRequests.filter(
      (r) => r.orderId === order.orderId
    );

    const helpWaUrl = `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
      `Hello ${shopName}, I need help with my Order ${order.orderId} (Mobile: ${order.customerMobile}).`
    )}`;

    const cancelItemList = order.items
      .map(
        (it) =>
          `• ${it.quantity}× ${it.title}${
            it.selectedSize ? ` (${it.selectedSize})` : ''
          } — ${formatINR(it.lineTotal)}`
      )
      .join('\n');

    const cancelNotifyWaUrl = `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
      `*ORDER CANCELLATION — ${shopName}*\n\n` +
        `Order ID: ${order.orderId}\n` +
        `Customer: ${order.customerName} (${order.customerMobile})\n` +
        `Status: Cancelled by Customer\n` +
        `Reason: ${order.cancellationReason || 'Ordered by mistake'}\n` +
        `Total Amount: ${formatINR(order.grandTotal)} (${order.paymentMethod})\n\n` +
        `Items:\n${cancelItemList}\n\n` +
        `Please confirm this cancellation. Thank you.`
    )}`;

    return (
      <div
        key={order.orderId}
        className="rounded-xl border border-[#E7DFD6] bg-[#FFFDF9] overflow-hidden shadow-xs"
      >
        {/* Order Header */}
        <div className="px-4 py-3 bg-[#F7F3EE] border-b border-[#E7DFD6] flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="font-display font-bold text-sm sm:text-base text-[#231713] tabular-nums">
              {order.orderId}
            </p>
            <p className="text-xs text-[#795548]">
              Placed {order.createdAt} · {order.paymentMethod}
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {!isCancelled &&
              order.status !== 'Refund Initiated' &&
              order.status !== 'Replacement Ordered' && (
              <button
                type="button"
                onClick={() =>
                  setCollapsedLiveTrack((prev) => ({
                    ...prev,
                    [order.orderId]: !prev[order.orderId],
                  }))
                }
                className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] active:scale-95 text-[#2B1B17] text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer touch-manipulation"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>{isLiveTrackExpanded ? 'Live Track' : 'Show Live Track'}</span>
              </button>
            )}
            <span
              className={`px-2.5 py-1 rounded-md text-xs font-bold ${
                isCancelled
                  ? 'bg-red-100 text-red-800 border border-red-200'
                  : order.status === 'Refund Initiated'
                    ? 'bg-purple-100 text-purple-900 border border-purple-300'
                    : order.status === 'Replacement Ordered'
                      ? 'bg-blue-100 text-blue-900 border border-blue-300'
                      : order.status === 'Delivered'
                        ? 'bg-emerald-100 text-[#15803D] border border-emerald-200'
                        : order.status === 'Out for Delivery' ||
                            order.status === 'Shipped'
                          ? 'bg-amber-100 text-amber-900 border border-amber-300'
                          : 'bg-[#3E2723] text-[#FACC15]'
              }`}
            >
              {getDisplayStatusLabel(order.status)}
            </span>
          </div>
        </div>

        {/* Estimated Delivery Strip */}
        <div
          className={`px-4 py-2 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 border-b ${
            isCancelled
              ? 'bg-red-50/70 border-red-100 text-red-800'
              : order.status === 'Refund Initiated'
                ? 'bg-purple-50 border-purple-200 text-purple-900'
                : order.status === 'Replacement Ordered'
                  ? 'bg-blue-50 border-blue-200 text-blue-900'
                  : order.status === 'Delivered'
                    ? 'bg-emerald-50/70 border-emerald-100 text-[#15803D]'
                    : 'bg-[#FFF9E6] border-[#F3E2B3] text-[#5D4037]'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>{estimatedDeliveryText}</span>
          </span>
          <span className="font-bold text-[#231713] tabular-nums">
            Total: {formatINR(order.grandTotal)}
          </span>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 space-y-4">
          {/* Zero-Cost 4-Digit Delivery OTP Badge (Crystal Clear for Customer) */}
          {!isCancelled &&
            order.status !== 'Refund Initiated' &&
            order.deliveryOtp && (
              <div
                className={`rounded-2xl border-2 p-3.5 sm:p-4 text-center space-y-1.5 shadow-xs ${
                  order.status === 'Delivered'
                    ? 'bg-emerald-50 border-emerald-300'
                    : 'bg-gradient-to-r from-emerald-600 via-emerald-700 to-green-700 text-white border-emerald-400'
                }`}
              >
                {order.status === 'Delivered' ? (
                  <p className="text-xs font-extrabold text-emerald-900">
                    ✅ डिलीवरी OTP ({order.deliveryOtp}) सत्यापित हो चुका है · ऑर्डर सफलतापूर्वक डिलीवर हुआ
                  </p>
                ) : (
                  <>
                    {order.reachedCustomerAt && (
                      <div className="mb-1 px-3 py-1 rounded-full bg-amber-300 text-slate-950 text-[11px] font-extrabold inline-flex items-center gap-1.5">
                        <span>🛵 राइडर आपके दरवाज़े पर पहुँच गए हैं ({order.reachedCustomerAt})</span>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <span className="text-xs sm:text-sm font-extrabold text-emerald-100">
                        🔐 डिलीवरी OTP:
                      </span>
                      <span className="px-4 py-1 rounded-xl bg-white text-emerald-800 font-mono font-black text-2xl sm:text-3xl tracking-[0.25em] shadow-sm tabular-nums">
                        {order.deliveryOtp}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-white leading-snug">
                      डिलीवरी OTP: {order.deliveryOtp} — सामान मिलने पर ही राइडर को बताएं
                    </p>
                  </>
                )}
              </div>
            )}

          {/* Assigned Pankaj Mega Mart Delivery Partner Strip */}
          {!isCancelled &&
            (order.assignedDeliveryBoyName || order.assignedRiderName) && (
              <div className="rounded-xl bg-indigo-50 border border-indigo-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-extrabold text-indigo-950">
                  🛵 Pankaj Mega Mart डिलीवरी पार्टनर:{' '}
                  {order.assignedDeliveryBoyName || order.assignedRiderName}
                </span>
                <span className="px-2 py-0.5 rounded-md bg-white border border-indigo-200 text-[11px] font-extrabold text-indigo-900">
                  {order.deliveryStatus === 'Confirmed'
                    ? '✅ राइडर ने ऑर्डर स्वीकार किया (Confirmed)'
                    : order.deliveryStatus === 'Delivered'
                      ? '✅ डिलीवरी पूरी हुई (Delivered)'
                      : order.deliveryStatus === 'Picked Up'
                        ? '📦 सामान पिकअप हो गया (Picked Up)'
                        : order.deliveryStatus === 'Transfer Requested'
                          ? '🔁 राइडर अपडेट किया जा रहा है'
                          : '🛵 डिलीवरी पार्टनर असाइन'}
                </span>
              </div>
            )}

          {/* Return / Exchange & Reverse Pickup Live Status Card */}
          {order.returnRequest && (
            <div
              className={`rounded-2xl border-2 p-3.5 sm:p-4 space-y-2.5 ${
                order.returnRequest.status === 'Pickup Scheduled'
                  ? 'bg-emerald-50 border-emerald-400'
                  : order.returnRequest.status === 'Picked Up'
                    ? 'bg-blue-50 border-blue-300'
                    : order.returnRequest.status === 'Completed'
                      ? 'bg-emerald-50 border-emerald-300'
                      : order.returnRequest.status === 'Rejected'
                        ? 'bg-red-50 border-red-300'
                        : 'bg-amber-50 border-amber-300'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs sm:text-sm font-extrabold text-slate-900">
                  {order.returnRequest.requestType === 'exchange'
                    ? '🔄 साइज़ / एक्सचेंज अनुरोध (Exchange)'
                    : '💸 सामान वापसी व रिफंड (Return & Refund)'}
                </p>
                <span
                  className={`px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold ${
                    order.returnRequest.status === 'Pickup Scheduled'
                      ? 'bg-indigo-600 text-white'
                      : order.returnRequest.status === 'Picked Up'
                        ? 'bg-blue-600 text-white'
                        : order.returnRequest.status === 'Completed'
                          ? 'bg-emerald-600 text-white'
                          : order.returnRequest.status === 'Rejected'
                            ? 'bg-red-600 text-white'
                            : 'bg-amber-600 text-white'
                  }`}
                >
                  {order.returnRequest.status}
                </span>
              </div>

              <div className="flex items-start gap-3">
                {order.returnRequest.photoDataUrl && (
                  <img
                    src={order.returnRequest.photoDataUrl}
                    alt="Return Proof"
                    className="w-14 h-14 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
                    loading="lazy"
                    decoding="async"
                  />
                )}
                <div className="min-w-0 flex-1 text-xs space-y-0.5 text-slate-700">
                  <p className="font-bold text-slate-900">
                    कारण: {order.returnRequest.reason}
                  </p>
                  {order.returnRequest.subReason && (
                    <p className="font-semibold text-amber-900">
                      सटीक वजह: {order.returnRequest.subReason}
                    </p>
                  )}
                  {order.returnRequest.preferredSize && (
                    <p className="font-semibold text-blue-800">
                      नया साइज़: {order.returnRequest.preferredSize}
                    </p>
                  )}
                  {order.returnRequest.note && (
                    <p className="text-[11px] text-slate-600">
                      नोट: {order.returnRequest.note}
                    </p>
                  )}
                  <p className="text-[11px] text-slate-500">
                    अनुरोध समय: {order.returnRequest.requestedAt}
                  </p>
                  {(order.returnRequest.assignedDeliveryBoyName ||
                    order.returnRequest.pickedUpByRiderName) && (
                    <p className="text-[11px] font-extrabold text-indigo-900">
                      🛵 Pankaj Mega Mart पिकअप पार्टनर:{' '}
                      {order.returnRequest.assignedDeliveryBoyName ||
                        order.returnRequest.pickedUpByRiderName}{' '}
                      (
                      {order.returnRequest.deliveryStatus === 'Confirmed'
                        ? 'राइडर ने पिकअप स्वीकार किया'
                        : order.returnRequest.deliveryStatus === 'Picked Up'
                          ? 'पिकअप पूरा हुआ'
                          : order.returnRequest.deliveryStatus ===
                              'Transfer Requested'
                            ? 'पार्टनर अपडेट हो रहा है'
                            : 'पिकअप असाइन किया गया'}
                      )
                    </p>
                  )}
                  {order.returnRequest.requestType === 'refund' && (
                    <p className="text-[11px] font-bold text-emerald-800">
                      रिफंड माध्यम:{' '}
                      {order.returnRequest.refundDestination === 'wallet'
                        ? '⚡ ऐप वॉलेट में तुरंत रिफंड (Instant Wallet Refund)'
                        : `🏦 सीधे बैंक / UPI खाते में रिफंड${
                            order.returnRequest.refundUpiOrBankDetails
                              ? ` (${order.returnRequest.refundUpiOrBankDetails})`
                              : ''
                          }`}
                    </p>
                  )}
                </div>
              </div>

              {/* 4-Stage 0–3 Days Refund Tracker */}
              {order.returnRequest.requestType === 'refund' &&
                order.returnRequest.status !== 'Rejected' && (() => {
                  const rr = order.returnRequest!;
                  const effectiveStage =
                    rr.refundStatus ||
                    (rr.status === 'Completed'
                      ? 'completed'
                      : rr.status === 'Picked Up'
                        ? 'processing'
                        : rr.status === 'Pickup Scheduled'
                          ? 'approved'
                          : 'pending');
                  const stages = [
                    { key: 'pending', label: 'जाँच में / Pending' },
                    { key: 'approved', label: 'मंज़ूर / Approved' },
                    {
                      key: 'processing',
                      label: '0–3 दिन में प्रोसेस हो रहा है / Processing',
                    },
                    { key: 'completed', label: 'रिफंड पूरा हुआ / Completed' },
                  ] as const;
                  const activeIdx = stages.findIndex(
                    (s) => s.key === effectiveStage
                  );
                  return (
                    <div className="p-3 rounded-xl bg-white/95 border border-emerald-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <p className="text-xs font-extrabold text-emerald-950">
                          💸 रिफंड स्टेटस (0–3 दिन रिफंड नीति)
                        </p>
                        {rr.refundPaidAt && effectiveStage === 'completed' && (
                          <span className="text-[11px] font-extrabold text-emerald-700">
                            Paid: {rr.refundPaidAt}
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                        {stages.map((st, idx) => {
                          const done = idx <= activeIdx;
                          return (
                            <div
                              key={st.key}
                              className={`p-2 rounded-lg border text-[11px] font-bold leading-snug ${
                                done
                                  ? 'bg-emerald-600 border-emerald-700 text-white'
                                  : 'bg-slate-50 border-slate-200 text-slate-500'
                              }`}
                            >
                              <span className="block text-[10px] opacity-85">
                                {done ? '✓ चरण ' : 'चरण '}
                                {idx + 1}
                              </span>
                              <span>{st.label}</span>
                            </div>
                          );
                        })}
                      </div>
                      <p className="text-[11px] font-semibold text-emerald-900">
                        रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पैसा वापस (Refund) कर दिया जाएगा।
                      </p>
                      {rr.refundDestination === 'wallet' &&
                        rr.walletCreditedAt && (
                          <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-300 flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-extrabold text-emerald-900">
                              👛 {formatINR(rr.walletCreditAmount || getOrderTotalRefundAmount(order))} आपके वॉलेट में जुड़ चुके हैं ({rr.walletCreditedAt})
                            </span>
                            {onOpenWallet && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenWallet();
                                }}
                                className="h-8 px-2.5 rounded-lg bg-emerald-700 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Wallet className="w-3.5 h-3.5" />
                                <span>मेरा वॉलेट देखें</span>
                              </button>
                            )}
                          </div>
                        )}
                    </div>
                  );
                })()}

              {order.returnRequest.liveInspection && (
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-[11px] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-extrabold text-indigo-950 inline-flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5 text-indigo-700" />
                      <span>
                        टीम जाँच रिपोर्ट: {order.returnRequest.liveInspection.conditionLabelHindi}
                      </span>
                    </span>
                    {order.returnRequest.liveInspection.aiVerdictOption && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black text-white ${
                          order.returnRequest.liveInspection.aiVerdictOption ===
                          'Return Approve'
                            ? 'bg-emerald-600'
                            : order.returnRequest.liveInspection
                                  .aiVerdictOption === 'Size-Color Exchange' ||
                                order.returnRequest.liveInspection
                                  .aiVerdictOption === 'Exchange Only'
                              ? 'bg-blue-600'
                              : 'bg-rose-600'
                        }`}
                      >
                        टीम फैसला: {order.returnRequest.liveInspection.aiVerdictOption}
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[10px] font-bold">
                    <div className="px-2 py-1 rounded-lg bg-white border border-indigo-100 text-slate-800">
                      सामान मैच:{' '}
                      <strong
                        className={
                          order.returnRequest.liveInspection
                            .productMatchStatus === 'mismatched'
                            ? 'text-rose-700'
                            : 'text-emerald-700'
                        }
                      >
                        {order.returnRequest.liveInspection
                          .productMatchStatus === 'mismatched'
                          ? 'गलत ✗'
                          : 'सही ✓'}
                      </strong>
                    </div>
                    <div className="px-2 py-1 rounded-lg bg-white border border-indigo-100 text-slate-800">
                      टूटा-फूटा / खराबी:{' '}
                      <strong
                        className={
                          order.returnRequest.liveInspection.hasDefectOrDamage
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }
                      >
                        {order.returnRequest.liveInspection.hasDefectOrDamage
                          ? 'हाँ'
                          : 'नहीं'}
                      </strong>
                    </div>
                  </div>
                  <p className="text-indigo-950 font-semibold leading-snug">
                    {order.returnRequest.liveInspection.defectDetailsHindi ||
                      order.returnRequest.liveInspection.damageObservedHindi}
                  </p>
                  {order.returnRequest.requestType === 'exchange' &&
                    (order.returnRequest.preferredSize ||
                      order.returnRequest.liveInspection.selectedNewColor) && (
                      <p className="px-2.5 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-950 font-extrabold">
                        🔄 एक्सचेंज विकल्प: पुराना पीस (
                        {[
                          order.items[0]?.selectedSize,
                          order.items[0]?.selectedColor,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'Original'}
                        ) ➔ नया पीस (
                        {order.returnRequest.preferredSize ||
                          [
                            order.returnRequest.liveInspection.selectedNewSize,
                            order.returnRequest.liveInspection.selectedNewColor,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        )
                      </p>
                    )}
                </div>
              )}

              {/* Bold Green 4-Digit Pickup OTP Box — Revealed ONLY after Admin approves Pickup */}
              {order.returnRequest.status === 'Pickup Scheduled' &&
                order.returnRequest.pickupOtp && (
                  <div className="rounded-xl bg-gradient-to-r from-emerald-600 via-emerald-700 to-green-700 text-white border-2 border-emerald-400 p-3.5 text-center space-y-1.5 shadow-xs">
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <span className="text-xs sm:text-sm font-extrabold text-emerald-100">
                        🔐 आपका वापसी पिकअप OTP (Pickup OTP):
                      </span>
                      <span className="px-4 py-1 rounded-xl bg-white text-emerald-800 font-mono font-black text-2xl sm:text-3xl tracking-[0.25em] shadow-sm tabular-nums">
                        {order.returnRequest.pickupOtp}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-white leading-snug">
                      पिकअप मंज़ूर हो गया है! सामान वापस देते समय डिलीवरी बॉय को यह 4-अंकों का पिकअप OTP ({order.returnRequest.pickupOtp}) बताएं।
                    </p>
                  </div>
                )}

              {order.returnRequest.status === 'Return Requested' && (
                <p className="text-[11px] font-bold text-amber-900 bg-white/80 px-3 py-2 rounded-lg border border-amber-200">
                  ⏳ ओनर की मंज़ूरी का इंतज़ार है। मंज़ूर होते ही यहाँ 4-अंकों का पिकअप OTP दिखेगा और 0–3 दिन में रिफंड प्रक्रिया शुरू होगी।
                </p>
              )}

              {order.returnRequest.status === 'Picked Up' && (
                <p className="text-xs font-extrabold text-blue-900 bg-white/85 px-3 py-2 rounded-lg border border-blue-200">
                  📦 सामान डिलीवरी बॉय द्वारा पिकअप हो गया है ({order.returnRequest.pickedUpAt || order.updatedAt}) · 🔐 Pickup OTP सत्यापित। रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पैसा वापस (Refund) कर दिया जाएगा।
                </p>
              )}

              {order.returnRequest.status === 'Completed' && (
                <p className="text-xs font-extrabold text-emerald-900 bg-white/85 px-3 py-2 rounded-lg border border-emerald-200">
                  ✅ आपका{' '}
                  {order.returnRequest.requestType === 'exchange'
                    ? 'एक्सचेंज (Exchange)'
                    : 'रिफंड (Refund)'}{' '}
                  सफलतापूर्वक पूरा हो गया है ({order.returnRequest.refundPaidAt || order.returnRequest.completedAt || order.updatedAt})!
                </p>
              )}

              {order.returnRequest.status === 'Rejected' && (
                <div className="text-xs font-bold text-red-900 bg-white/90 px-3 py-2 rounded-lg border border-red-200 space-y-0.5">
                  <p className="font-extrabold">
                    ❌ आपका रिटर्न / एक्सचेंज अनुरोध अस्वीकार कर दिया गया है।
                  </p>
                  {order.returnRequest.rejectionReason && (
                    <p className="text-red-800">
                      स्टोर का कारण: {order.returnRequest.rejectionReason}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Delivery Attempt Failed Alert (if Delivery Boy logged a failed attempt) */}
          {!isCancelled &&
            order.status !== 'Delivered' &&
            order.lastDeliveryAttemptReason && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-0.5">
                <p className="font-extrabold">
                  ⚠️ डिलीवरी प्रयास अपडेट ({order.lastDeliveryAttemptAt || order.updatedAt}):
                </p>
                <p className="font-semibold">
                  {order.lastDeliveryAttemptReason} — हमारी टीम जल्द दोबारा संपर्क करेगी।
                </p>
              </div>
            )}

          {/* LIVE TRACK: 4-Stage Visual Progress Bar with Timestamps & Location Status */}
          {order.status === 'Refund Initiated' ? (
            <div className="p-3.5 rounded-xl bg-purple-50 border border-purple-200 flex items-start gap-2.5 text-xs sm:text-sm text-purple-950">
              <div className="w-8 h-8 rounded-full bg-purple-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                <Check className="w-4 h-4 stroke-[3]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-extrabold text-purple-950">
                  Refund Initiated ✓ / आपका रिफंड शुरू कर दिया गया है
                </p>
                <p className="text-[11px] sm:text-xs text-purple-800 font-semibold mt-0.5">
                  आपका रिफंड अनुरोध कन्फर्म हो गया है। राशि {formatINR(getOrderTotalRefundAmount(order))} की प्रक्रिया शुरू हो गई है और टीम जल्द ही संपर्क करेगी।
                </p>
              </div>
            </div>
          ) : order.status === 'Replacement Ordered' ? (
            <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 flex items-start gap-2.5 text-xs sm:text-sm text-blue-950">
              <div className="w-8 h-8 rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                <Check className="w-4 h-4 stroke-[3]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-extrabold text-blue-950">
                  Replacement Ordered ✓ / आपका नया रिप्लेसमेंट पीस बुक हो गया है
                </p>
                <p className="text-[11px] sm:text-xs text-blue-800 font-semibold mt-0.5">
                  नए पीस का रिप्लेसमेंट ऑर्डर तैयार किया जा रहा है। डिलीवरी पार्टनर जल्द ही पुराना पीस लेकर नया पीस देगा।
                </p>
              </div>
            </div>
          ) : isCancelled ? (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-2.5 text-xs sm:text-sm text-red-900">
              <div className="flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-full bg-red-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <Check className="w-4 h-4 stroke-[3]" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-extrabold text-red-900">
                    Order Cancelled ✓ / आपका ऑर्डर रद्द हो गया है
                  </p>
                  <p className="text-[11px] sm:text-xs text-red-700 font-semibold mt-0.5">
                    {justCancelledOrderId === order.orderId
                      ? 'Your cancellation is confirmed & saved in Pankaj Mega Mart.'
                      : 'This order has been cancelled.'}
                  </p>
                  {order.cancellationReason && (
                    <div className="mt-2 inline-flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-red-200 text-xs text-red-900 shadow-2xs">
                      <span className="font-extrabold">❌ Cancelled Reason:</span>
                      <span className="font-semibold">
                        {order.cancellationReason}
                      </span>
                    </div>
                  )}
                </div>
              </div>
              <a
                href={cancelNotifyWaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto h-9 px-3.5 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>Notify Store on WhatsApp</span>
              </a>
            </div>
          ) : (
            isLiveTrackExpanded && (
              <div className="p-3.5 sm:p-4 rounded-xl bg-[#FAF6F1] border border-[#E7DFD6] space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wide text-[#3E2723]">
                    <Navigation className="w-3.5 h-3.5 text-[#D97706]" />
                    <span>Live Delivery Tracking</span>
                  </div>
                  <span className="text-[11px] font-semibold text-[#795548]">
                    Updated: {order.updatedAt || order.createdAt}
                  </span>
                </div>

                {/* Live Google Maps Rider Pin + Live Countdown Timer */}
                <LiveOrderMapCard order={order} />

                {/* 2-Step Smart Delivery Partner Call Strip (In-App 15s -> Auto Direct SIM Fallback) */}
                {order.status !== 'Delivered' && (
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-emerald-950">
                        🛵{' '}
                        {order.assignedRiderName
                          ? `डिलीवरी पार्टनर: ${order.assignedRiderName}`
                          : 'डिलीवरी सहायता (Delivery Support)'}
                      </p>
                      <p className="text-[10px] font-semibold text-emerald-800">
                        पहले इंटरनेट कॉल लगेगी (8s) — जवाब न मिलने पर सीधी SIM कॉल लग जाएगी
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <TestRingtoneButton compact tone="light" />
                      <button
                        type="button"
                        onClick={() => setActiveDeliveryCallOrder(order)}
                        className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs shrink-0 cursor-pointer touch-manipulation"
                      >
                        <PhoneCall className="w-3.5 h-3.5 shrink-0" />
                        <span>📞 डिलीवरी बॉय को कॉल करें</span>
                      </button>
                    </div>
                  </div>
                )}

                {/* Live Rider / Admin Location Update Banner */}
                {order.trackingLocationNote?.trim() && (
                  <div className="p-2.5 rounded-lg bg-[#1E3A8A] text-white flex items-start gap-2 text-xs">
                    <MapPin className="w-4 h-4 text-[#FFE500] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wider text-[#FFE500]">
                        Live Location Update
                      </p>
                      <p className="font-semibold text-white mt-0.5">
                        {order.trackingLocationNote}
                      </p>
                    </div>
                  </div>
                )}

                {/* 4-Stage Visual Progress Bar with Timestamps & Location */}
                <div className="space-y-0">
                  {liveStages.map((stage, idx) => {
                    const completed = idx <= currentStepIndex;
                    const isCurrent = idx === currentStepIndex;
                    const isLast = idx === liveStages.length - 1;
                    return (
                      <div key={stage.title} className="flex gap-3 relative">
                        <div className="flex flex-col items-center">
                          <div
                            className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 border-2 z-10 ${
                              completed
                                ? 'bg-[#3E2723] border-[#3E2723] text-[#FACC15]'
                                : 'bg-[#FFFDF9] border-[#D6C9BC] text-[#8D6E63]'
                            } ${isCurrent ? 'ring-4 ring-[#FACC15]/35' : ''}`}
                          >
                            {completed ? (
                              <Check className="w-3.5 h-3.5" />
                            ) : (
                              idx + 1
                            )}
                          </div>
                          {!isLast && (
                            <div
                              className={`w-0.5 flex-1 min-h-[26px] ${
                                idx < currentStepIndex
                                  ? 'bg-[#3E2723]'
                                  : 'bg-[#DDD3C8]'
                              }`}
                            />
                          )}
                        </div>
                        <div className={`min-w-0 flex-1 ${isLast ? 'pb-0' : 'pb-3'}`}>
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <p
                              className={`text-xs sm:text-sm leading-tight ${
                                isCurrent
                                  ? 'font-bold text-[#231713]'
                                  : completed
                                    ? 'font-semibold text-[#3E2723]'
                                    : 'font-medium text-[#8D6E63]'
                              }`}
                            >
                              {stage.title}
                            </p>
                            {completed && stage.timestamp && (
                              <span className="text-[10px] sm:text-[11px] font-semibold text-[#795548] tabular-nums">
                                {stage.timestamp}
                              </span>
                            )}
                          </div>
                          <p
                            className={`text-[11px] mt-0.5 ${
                              completed ? 'text-[#5D4037]' : 'text-[#9E8B80]'
                            }`}
                          >
                            {stage.location}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )
          )}

          {/* Product Items with Image, Title, Size & Price */}
          <div className="pt-3 border-t border-[#E7DFD6] space-y-2.5 text-xs sm:text-sm">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-1.5 font-semibold text-[#5D4037]">
                <PackageCheck className="w-4 h-4" />
                <span>Ordered Items ({order.items.length})</span>
              </div>
              {!isCancelled && (
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-bold ${
                    orderReplacementEnabled
                      ? 'bg-emerald-50 text-[#15803D] border border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  {orderReplacementEnabled ? (
                    <ShieldCheck className="w-3 h-3" />
                  ) : (
                    <ShieldAlert className="w-3 h-3" />
                  )}
                  <span>{orderPolicyLabel}</span>
                </span>
              )}
            </div>

            <ul className="space-y-2">
              {order.items.filter(isPankajMegaMartLineItem).map((item) => {
                const thumb = item.image || productPhotoMap.get(item.productId);
                return (
                  <li
                    key={item.id}
                    className="flex items-center gap-3 p-2 rounded-lg bg-[#FAF6F1] border border-[#EFE7DF]"
                  >
                    <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg overflow-hidden bg-slate-50 border border-[#E7DFD6] shrink-0 flex items-center justify-center">
                      {thumb && !brokenOrderThumbIds[item.id] ? (
                        <img
                          src={thumb}
                          alt={item.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                          loading="lazy"
                          decoding="async"
                          onError={() =>
                            setBrokenOrderThumbIds((prev) =>
                              prev[item.id] ? prev : { ...prev, [item.id]: true }
                            )
                          }
                        />
                      ) : (
                        <CleanProductFallback compact />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-xs sm:text-sm text-[#231713] line-clamp-2 leading-snug">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-[#795548] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        {item.selectedSize && (
                          <span>
                            Size: <strong>{item.selectedSize}</strong>
                          </span>
                        )}
                        {item.selectedColor && (
                          <span>Color: {item.selectedColor}</span>
                        )}
                        <span>Qty: {item.quantity}</span>
                      </p>
                      {item.sellerShopName && (
                        <p className="text-[11px] font-bold text-teal-800 mt-0.5">
                          🏪 Sold by: {item.sellerShopName}
                        </p>
                      )}
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <p className="text-xs sm:text-sm font-bold text-[#231713]">
                        {formatINR(item.lineTotal)}
                      </p>
                      {item.quantity > 1 && (
                        <p className="text-[10px] text-[#8D6E63]">
                          {formatINR(item.unitPrice)} each
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Saved Delivery Address + Update Address Trigger (when still Order Confirmed) */}
            <div className="p-3 rounded-lg bg-[#F7F3EE] border border-[#E7DFD6] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-start gap-2 text-[#5D4037] min-w-0">
                <MapPin className="w-4 h-4 text-[#3E2723] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-bold text-[#231713]">
                    {order.customerName} · {order.customerMobile}
                  </p>
                  <p className="text-[#5D4037] leading-relaxed">
                    {order.address}
                    {order.landmark ? `, Near ${order.landmark}` : ''},{' '}
                    {order.cityState} - {order.pincode}
                  </p>
                </div>
              </div>
              <div className="sm:text-right shrink-0 pt-1.5 sm:pt-0 border-t sm:border-t-0 border-[#E7DFD6] tabular-nums">
                <p className="text-[11px] text-[#795548]">Total Payable</p>
                <p className="text-sm sm:text-base font-extrabold text-[#231713]">
                  {formatINR(order.grandTotal)}
                </p>
                {(order.walletUsedAmount || 0) > 0 && (
                  <p className="text-[10px] font-extrabold text-emerald-700">
                    👛 वॉलेट उपयोग: -{formatINR(order.walletUsedAmount || 0)}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Inline Update Delivery Address Form (Order Confirmed stage only) */}
          {editingAddressOrderId === order.orderId && canUpdateAddress && (
            <form
              onSubmit={(e) => handleSaveEditedAddress(e, order)}
              className="p-3.5 rounded-xl bg-[#FAF6F1] border border-[#D6C9BC] space-y-2.5"
            >
              <p className="text-xs font-bold text-[#231713]">
                Update Delivery Address for {order.orderId}
              </p>
              {editAddressError && (
                <p className="text-xs font-semibold text-red-700">
                  {editAddressError}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="Full Name *"
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#D6C9BC] text-xs"
                />
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={editMobile}
                  onChange={(e) =>
                    setEditMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                  }
                  placeholder="10-digit Mobile *"
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#D6C9BC] text-xs tabular-nums"
                />
              </div>
              <input
                type="text"
                value={editAddress}
                onChange={(e) => setEditAddress(e.target.value)}
                placeholder="House No., Street, Colony *"
                className="w-full h-9 px-2.5 rounded-lg bg-white border border-[#D6C9BC] text-xs"
              />
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={editLandmark}
                  onChange={(e) => setEditLandmark(e.target.value)}
                  placeholder="Landmark (optional)"
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#D6C9BC] text-xs"
                />
                <input
                  type="text"
                  value={editCityState}
                  onChange={(e) => setEditCityState(e.target.value)}
                  placeholder="City & State *"
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#D6C9BC] text-xs"
                />
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={6}
                  value={editPincode}
                  onChange={(e) =>
                    setEditPincode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="6-digit Pincode *"
                  className="h-9 px-2.5 rounded-lg bg-white border border-[#D6C9BC] text-xs tabular-nums"
                />
              </div>
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="submit"
                  className="min-h-[44px] h-11 px-4 rounded-lg bg-[#3E2723] text-[#FACC15] text-xs font-bold cursor-pointer touch-manipulation"
                >
                  Save New Address
                </button>
                <button
                  type="button"
                  onClick={() => setEditingAddressOrderId(null)}
                  className="min-h-[44px] h-11 px-4 rounded-lg bg-white border border-[#D6C9BC] text-[#5D4037] text-xs font-semibold cursor-pointer touch-manipulation"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Existing Replacement Requests Status */}
          {orderRepRequests.length > 0 && (
            <div className="space-y-1.5">
              {orderRepRequests.map((req) => (
                <div
                  key={req.id}
                  className="p-2.5 rounded-lg bg-[#F7F3EE] border border-[#E7DFD6] text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="font-bold text-[#231713]">
                      Replacement Request: {req.itemTitle}
                      {req.requestedSize ? ` → Size ${req.requestedSize}` : ''}
                    </p>
                    <p className="text-[#5D4037]">{req.requestedReason}</p>
                    {req.adminNote && (
                      <p className="text-[#3E2723] font-semibold mt-0.5">
                        Store Note: {req.adminNote}
                      </p>
                    )}
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-bold shrink-0 ${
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
              ))}
            </div>
          )}

          {/* Action Buttons Row */}
          <div className="pt-2.5 border-t border-[#F0E8DF] flex flex-wrap gap-2.5">
            {/* Update Delivery Address (only in Order Confirmed / Order Placed stage) */}
            {canUpdateAddress && (
              <button
                type="button"
                onClick={() => handleStartEditAddress(order)}
                className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#FFFDF9] hover:bg-[#F7F3EE] active:scale-[0.98] border border-[#3E2723] text-[#3E2723] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Update Delivery Address</span>
              </button>
            )}

            {/* Cancel Order Button (Order Placed or Packed) — opens dedicated reason popup */}
            {canCustomerCancel && (
              <button
                type="button"
                onClick={() => {
                  setCancellingOrderId(order.orderId);
                  setSelectedCancelReason('');
                  setCustomCancelReason('');
                  setEditingAddressOrderId(null);
                  setReplacingOrderId(null);
                }}
                className="min-h-[44px] h-11 px-4 rounded-lg bg-red-600 hover:bg-red-700 active:scale-[0.98] text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer touch-manipulation"
              >
                <XCircle className="w-4 h-4" />
                <span>Cancel Order</span>
              </button>
            )}

            {/* One-Tap Buy Again */}
            <button
              type="button"
              onClick={() => onBuyAgain(order)}
              className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#3E2723] hover:bg-[#5D4037] active:scale-[0.98] text-[#FACC15] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Buy Again</span>
            </button>

            {/* Digital Order Bill / Cancellation Bill (Always Available) */}
            <button
              type="button"
              onClick={() => onViewInvoice(order)}
              className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#F43397] hover:bg-[#D91B7E] active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer touch-manipulation"
            >
              <FileText className="w-3.5 h-3.5 text-[#FFE500]" />
              <span>📄 View Bill / बिल देखें</span>
            </button>

            {/* Rate Order / Product Experience */}
            {onOpenRateOrder && order.status !== 'Cancelled' && (
              <button
                type="button"
                onClick={() => onOpenRateOrder(order)}
                className={`min-h-[44px] h-11 px-3.5 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 border cursor-pointer touch-manipulation active:scale-[0.98] transition-colors ${
                  ratedOrderIds.includes(order.orderId)
                    ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-800'
                    : 'bg-amber-50 hover:bg-amber-100 border-amber-400 text-amber-900'
                }`}
              >
                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                <span>
                  {ratedOrderIds.includes(order.orderId)
                    ? 'Rated ★ (फिर रेट करें)'
                    : 'रेट करें (Rate Order ★)'}
                </span>
              </button>
            )}

            {/* Admin / Seller Sent Live Exchange Inspection Request Banner */}
            {!order.returnRequest &&
              order.liveInspectionInvite?.status === 'pending' &&
              onSubmitReturnRequest && (
                <div className="w-full p-3 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-rose-600 text-white space-y-2 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-xs font-extrabold flex items-center gap-1.5">
                      <Video className="w-4 h-4 text-[#FACC15] shrink-0" />
                      <span>
                        📹 {order.liveInspectionInvite.requestedByName} ने लाइव एक्सचेंज जाँच माँगी है!
                      </span>
                    </p>
                  </div>
                  {order.liveInspectionInvite.reasonNote && (
                    <p className="text-[11px] text-indigo-100 font-semibold">
                      नोट: {order.liveInspectionInvite.reasonNote}
                    </p>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setReturnModalState({
                        order,
                        hoursRemaining: returnWindow.hoursRemaining || 72,
                        triggeredBy:
                          order.liveInspectionInvite?.requestedBy === 'seller'
                            ? 'seller_invite'
                            : 'admin_invite',
                      });
                      setCancellingOrderId(null);
                      setEditingAddressOrderId(null);
                      setReplacingOrderId(null);
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#FACC15] hover:bg-yellow-300 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 shadow cursor-pointer"
                  >
                    <Video className="w-4 h-4" />
                    <span>🔦 लाइव क्वालिटी चेक कैमरा व टॉर्च खोलें (Start Live Quality Check)</span>
                  </button>
                </div>
              )}

            {/* 3-Day Fraud-Proof Return / Exchange Button (ONLY on Delivered orders within 3 days) */}
            {returnWindow.isDelivered && !order.returnRequest && (
              returnWindow.withinWindow && onSubmitReturnRequest ? (
                <button
                  type="button"
                  onClick={() => {
                    setReturnModalState({
                      order,
                      hoursRemaining: returnWindow.hoursRemaining,
                      triggeredBy: 'customer',
                    });
                    setCancellingOrderId(null);
                    setEditingAddressOrderId(null);
                    setReplacingOrderId(null);
                  }}
                  className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#D81B60] hover:bg-[#AD1457] active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer touch-manipulation"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>🔄 Live Return / Exchange (लाइव जाँच)</span>
                </button>
              ) : returnWindow.expired ? (
                <span
                  aria-disabled="true"
                  className="min-h-[44px] h-11 px-3.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-500 text-xs font-bold inline-flex items-center gap-1.5 select-none"
                >
                  <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>3 दिन की वापसी सीमा समाप्त</span>
                </span>
              ) : null
            )}

            {/* Request Replacement (legacy pre-delivery fallback if enabled) */}
            {canRequestReplacement && (
              <button
                type="button"
                onClick={() => {
                  const nextOpen =
                    replacingOrderId === order.orderId ? null : order.orderId;
                  setReplacingOrderId(nextOpen);
                  setReplaceItemTitle(order.items[0]?.title || 'Order Item');
                  setReplaceSize('');
                  setReplaceReason('');
                  setCancellingOrderId(null);
                  setEditingAddressOrderId(null);
                }}
                className="min-h-[44px] h-11 px-3.5 rounded-lg bg-amber-50 hover:bg-amber-100 active:scale-[0.98] border border-amber-300 text-amber-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Request Replacement</span>
              </button>
            )}

            {/* 2-Step Smart Call Delivery Partner Button in Action Row */}
            {!isCancelled &&
              order.status !== 'Delivered' &&
              order.status !== 'Refund Initiated' && (
                <button
                  type="button"
                  onClick={() => setActiveDeliveryCallOrder(order)}
                  className="min-h-[44px] h-11 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-2xs cursor-pointer touch-manipulation"
                >
                  <PhoneCall className="w-3.5 h-3.5 shrink-0" />
                  <span>📞 डिलीवरी बॉय को कॉल करें (Call Delivery)</span>
                </button>
              )}

            {/* Direct Call & WhatsApp Help Buttons */}
            {storeSettings.featureFlags.customerHelpButtons && (
              <>
                <a
                  href={`mailto:${ownerEmail}?subject=${encodeURIComponent(`Order Help: ${order.orderId}`)}`}
                  className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#FFFDF9] hover:bg-[#F7F3EE] active:scale-[0.98] border border-[#D6C9BC] text-[#3E2723] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                >
                  <Mail className="w-3.5 h-3.5 text-[#5D4037]" />
                  <span>Email Help</span>
                </a>
                <a
                  href={helpWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] h-11 px-3.5 rounded-lg bg-[#15803D] hover:bg-[#166534] active:scale-[0.98] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>WhatsApp Help</span>
                </a>
              </>
            )}
          </div>



          {/* Inline Replacement Request Form */}
          {replacingOrderId === order.orderId && canRequestReplacement && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!replaceReason.trim()) return;
                const req: ReplacementRequest = {
                  id: `rep-${Date.now()}-${Math.random()
                    .toString(36)
                    .slice(2, 5)}`,
                  orderId: order.orderId,
                  customerName: order.customerName,
                  customerMobile: order.customerMobile,
                  itemTitle:
                    replaceItemTitle || order.items[0]?.title || 'Order Item',
                  requestedSize: replaceSize.trim() || undefined,
                  requestedReason: replaceReason.trim(),
                  status: 'Pending',
                  createdAt: new Date().toLocaleString('en-IN', {
                    day: '2-digit',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                  createdTimestamp: Date.now(),
                };
                onSubmitReplacement(req);
                setReplacingOrderId(null);
                setReplaceReason('');
                setReplaceSize('');
                setReplaceNotice(
                  `Replacement request submitted for ${order.orderId}. Store admin will review shortly.`
                );
              }}
              className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 space-y-2.5"
            >
              <p className="text-xs font-bold text-amber-950">
                Request Size / Item Replacement ({orderPolicyLabel})
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={replaceItemTitle}
                  onChange={(e) => setReplaceItemTitle(e.target.value)}
                  className="h-9 px-2.5 rounded-lg bg-white border border-amber-300 text-xs font-medium"
                >
                  {order.items.map((it) => (
                    <option key={it.id} value={it.title}>
                      {it.title} ({it.selectedSize})
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={replaceSize}
                  onChange={(e) => setReplaceSize(e.target.value)}
                  placeholder="Preferred new size (optional, e.g. L)"
                  className="h-9 px-2.5 rounded-lg bg-white border border-amber-300 text-xs"
                />
              </div>
              <textarea
                rows={2}
                required
                value={replaceReason}
                onChange={(e) => setReplaceReason(e.target.value)}
                placeholder="Reason for replacement (e.g. Size too tight, damaged item)"
                className="w-full p-2.5 rounded-lg bg-white border border-amber-300 text-xs"
              />
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="submit"
                  className="min-h-[44px] h-11 px-4 rounded-lg bg-[#3E2723] text-[#FACC15] text-xs font-bold cursor-pointer touch-manipulation"
                >
                  Submit Request
                </button>
                <button
                  type="button"
                  onClick={() => setReplacingOrderId(null)}
                  className="min-h-[44px] h-11 px-4 rounded-lg bg-white border border-amber-300 text-amber-900 text-xs font-semibold cursor-pointer touch-manipulation"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      role="region"
      aria-label="My Orders and Live Tracking"
      className="w-full max-w-full min-h-screen bg-[#D81B60] relative z-10 flex flex-col box-border overflow-x-hidden"
    >
      {/* Sticky Native Top Header with Large 1-Tap Back Button */}
      <div className="sticky top-0 z-30 w-full max-w-full bg-[#C2185B] text-white border-b border-white/20 px-2.5 sm:px-6 py-2 flex items-center justify-between gap-2 box-border">
        <button
          type="button"
          onClick={onClose}
          aria-label="वापस जाएं / Go Back"
          className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-extrabold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
        >
          <ArrowLeft className="w-5 h-5 shrink-0" />
          <span>वापस जाएं</span>
        </button>
        <div className="flex items-center gap-1.5 min-w-0">
          <Truck className="w-4 h-4 text-[#FFE500] shrink-0" />
          <h2 className="font-display font-extrabold text-sm sm:text-base truncate">
            My Orders &amp; Tracking
          </h2>
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="w-full bg-[#C2185B] border-b border-white/20 px-2.5 sm:px-6 py-2 shrink-0 box-border">
        <div className="w-full max-w-3xl mx-auto flex items-center gap-2 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('history')}
            className={`pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation ${
              activeTab === 'history'
                ? 'bg-white text-[#AD1457] shadow-sm'
                : 'bg-white/15 text-white border border-white/25'
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            <span>My Orders ({myHistoryOrders.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('track')}
            className={`pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 sm:px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation ${
              activeTab === 'track'
                ? 'bg-white text-[#AD1457] shadow-sm'
                : 'bg-white/15 text-white border border-white/25'
            }`}
          >
            <Search className="w-4 h-4 shrink-0" />
            <span>Track by ID / Mobile</span>
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 w-full max-w-3xl mx-auto px-2.5 sm:px-6 py-4 pb-12 space-y-4 box-border overflow-x-hidden">
          {cancelConfirmationPopup && (
            <div
              role="status"
              aria-live="polite"
              className="relative rounded-2xl border-2 border-red-300 bg-gradient-to-r from-red-50 via-rose-50 to-orange-50 p-4 shadow-md"
            >
              <button
                type="button"
                onClick={() => setCancelConfirmationPopup(null)}
                aria-label="Dismiss cancellation confirmation"
                className="absolute top-1.5 right-1.5 z-10 min-w-[44px] min-h-[44px] w-11 h-11 rounded-full bg-white/90 hover:bg-white text-red-700 flex items-center justify-center border border-red-200 cursor-pointer touch-manipulation"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-start gap-3.5 pr-11">
                <div className="animate-check-pop w-12 h-12 rounded-full bg-gradient-to-br from-red-600 to-rose-600 text-white flex items-center justify-center shrink-0 shadow-md ring-4 ring-red-200/70">
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="w-7 h-7"
                    aria-hidden="true"
                  >
                    <path
                      d="M5 13l4 4L19 7"
                      stroke="currentColor"
                      strokeWidth="3.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className="animate-check-draw"
                    />
                  </svg>
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="font-display font-extrabold text-sm sm:text-base text-red-900 leading-snug">
                    Order Cancelled ✓ / आपका ऑर्डर रद्द हो गया है
                  </p>
                  <p className="text-xs text-red-800 font-semibold">
                    Order{' '}
                    <span className="font-extrabold tabular-nums">
                      #{cancelConfirmationPopup.orderId}
                    </span>{' '}
                    has been cancelled successfully.
                    {cancelConfirmationPopup.reason
                      ? ` (${cancelConfirmationPopup.reason})`
                      : ''}
                  </p>
                  <div className="pt-1 flex flex-wrap items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => {
                        unlockOrderAudio();
                        playOrderCancelledFeedback(shopName);
                      }}
                      className="min-h-[44px] h-11 px-4 rounded-lg bg-red-600 hover:bg-red-700 active:scale-[0.98] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer touch-manipulation"
                    >
                      <Volume2 className="w-4 h-4" />
                      <span>Replay Voice</span>
                    </button>
                    <a
                      href={cancelConfirmationPopup.whatsappUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[44px] h-11 px-4 rounded-lg bg-[#15803D] hover:bg-[#166534] active:scale-[0.98] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer touch-manipulation"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>Notify Store on WhatsApp</span>
                    </a>
                  </div>
                </div>
              </div>
            </div>
          )}
          {addressUpdatedNotice && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm font-semibold text-[#15803D]">
              {addressUpdatedNotice}
            </div>
          )}
          {replaceNotice && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs sm:text-sm font-semibold text-[#15803D]">
              {replaceNotice}
            </div>
          )}

          {/* Quick Mobile Sync Bar on My Orders tab */}
          {activeTab === 'history' && (
            <form
              onSubmit={handleLinkMobile}
              className="p-3 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] flex flex-col sm:flex-row sm:items-center gap-2"
            >
              <div className="flex items-center gap-2 text-xs text-[#5D4037] flex-1 min-w-0">
                <Smartphone className="w-4 h-4 text-[#3E2723] shrink-0" />
                <span className="leading-snug">
                  {savedCustomerMobiles.length > 0 ? (
                    <>
                      Showing orders from this phone &amp; mobile:{' '}
                      <strong className="text-[#231713] tabular-nums">
                        {savedCustomerMobiles.join(', ')}
                      </strong>
                    </>
                  ) : (
                    'Enter your 10-digit mobile number to automatically load all your orders:'
                  )}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={mobileLinkInput}
                  onChange={(e) =>
                    setMobileLinkInput(
                      e.target.value.replace(/\D/g, '').slice(0, 10)
                    )
                  }
                  placeholder="10-digit mobile"
                  aria-label="Load orders by 10-digit mobile number"
                  className="w-36 h-8 px-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs text-[#231713] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                />
                <button
                  type="submit"
                  disabled={mobileLinkInput.length !== 10 || isSyncingHistory}
                  className="h-8 px-3 rounded-lg bg-[#3E2723] disabled:opacity-50 text-[#FACC15] text-xs font-bold whitespace-nowrap"
                >
                  {isSyncingHistory ? 'Loading...' : 'Find'}
                </button>
              </div>
            </form>
          )}

          {/* Search Form */}
          {activeTab === 'track' && (
            <form onSubmit={handleSearch} className="space-y-2">
              <label
                htmlFor="track-order-input"
                className="block text-xs sm:text-sm font-bold text-white"
              >
                Enter your 10-digit Mobile Number or Order ID (e.g. #
                {storeSettings.orderIdPrefix || 'PMM'}1024)
              </label>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#D81B60] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="track-order-input"
                    type="text"
                    value={queryInput}
                    onChange={(e) => setQueryInput(e.target.value)}
                    placeholder={`Mobile Number or Order ID (#${
                      storeSettings.orderIdPrefix || 'PMM'
                    }1024)`}
                    className="w-full h-11 pl-9 pr-3 rounded-xl bg-white border border-white/40 text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-white shadow-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isSearching}
                  className="h-11 px-5 rounded-xl bg-[#880E4F] hover:bg-[#6A0A3D] border border-white/25 text-white text-sm font-bold inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors shadow-sm"
                >
                  {isSearching ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <span>Track</span>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* Results */}
          {activeTab === 'history' &&
          isSyncingHistory &&
          ordersToRender.length === 0 ? (
            <div className="py-10 text-center text-sm text-white font-semibold flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Loading your orders...</span>
            </div>
          ) : activeTab === 'history' && ordersToRender.length === 0 ? (
            <div className="py-10 text-center rounded-2xl bg-white border border-white/30 shadow-md px-4 space-y-2">
              <Package className="w-8 h-8 text-[#D81B60] mx-auto" />
              <p className="font-display font-bold text-sm text-[#231713]">
                No orders found on this phone yet
              </p>
              <p className="text-xs sm:text-sm text-[#795548] max-w-sm mx-auto">
                Orders you place appear here automatically with live 4-step
                delivery tracking. You can also enter your 10-digit mobile
                number above.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('track')}
                className="mt-2 h-9 px-4 rounded-lg bg-[#D81B60] text-white text-xs font-bold"
              >
                Track by Order ID / Mobile
              </button>
            </div>
          ) : activeTab === 'track' && !searchedQuery ? (
            <div className="py-10 text-center rounded-2xl bg-white border border-white/30 shadow-md px-4">
              <Package className="w-8 h-8 text-[#D81B60] mx-auto mb-2" />
              <p className="font-display font-bold text-sm text-[#231713]">
                Live 4-Stage Delivery Tracker
              </p>
              <p className="text-xs sm:text-sm text-[#795548] mt-1 max-w-sm mx-auto">
                Enter your Order ID or 10-digit mobile number to view live
                delivery location, timestamps, update address, or cancel before
                shipping.
              </p>
            </div>
          ) : isSearching && ordersToRender.length === 0 ? (
            <div className="py-10 text-center text-sm text-white font-semibold">
              Looking up your order...
            </div>
          ) : ordersToRender.length === 0 ? (
            <div className="py-10 text-center rounded-2xl bg-white border border-white/30 shadow-md px-4">
              <p className="font-display font-bold text-sm text-[#231713]">
                No order found for “{searchedQuery}”
              </p>
              <p className="text-xs sm:text-sm text-[#795548] mt-1">
                Double-check your Order ID or 10-digit mobile number used at
                checkout.
              </p>
            </div>
          ) : (
            <div className="space-y-5">{ordersToRender.map(renderOrderCard)}</div>
          )}
      </div>

      {/* Dedicated Full-Screen Bilingual Cancellation Reason View — Rendered STRICTLY when "Cancel Order" is clicked */}
      {(() => {
        if (!cancellingOrderId) return null;
        const targetOrder = ordersToRender.find(
          (o) =>
            o.orderId === cancellingOrderId &&
            (o.status === 'Order Placed' || o.status === 'Packed')
        );
        if (!targetOrder) return null;

        const isOtherSelected = selectedCancelReason === 'other';

        return (
          <div
            role="region"
            aria-label="ऑर्डर कैंसिल करने का कारण चुनें / Select Cancellation Reason"
            className="fixed inset-0 z-[70] w-full max-w-full min-h-screen bg-[#D81B60] flex flex-col overflow-y-auto overflow-x-hidden box-border"
          >
            {/* Header */}
            <div className="sticky top-0 z-30 w-full px-2.5 sm:px-6 py-2.5 bg-[#C2185B] border-b border-white/20 text-white flex items-center justify-between gap-2 shrink-0 box-border">
              <button
                type="button"
                onClick={closeCancelModal}
                aria-label="वापस जाएं / Go Back"
                className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-extrabold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
              >
                <ArrowLeft className="w-5 h-5 shrink-0" />
                <span>वापस जाएं</span>
              </button>
              <div className="min-w-0 text-right flex-1">
                <h3 className="font-display font-extrabold text-xs sm:text-base leading-snug truncate">
                  ऑर्डर कैंसिल का कारण चुनें
                </h3>
                <p className="text-[11px] text-pink-100 font-semibold truncate">
                  Order {targetOrder.orderId} · {formatINR(targetOrder.grandTotal)}
                </p>
              </div>
            </div>

            {/* 7 Bilingual One-Tap Radio Cards */}
            <div className="flex-1 w-full max-w-xl mx-auto px-2.5 sm:px-5 py-4 pb-36 space-y-2.5 box-border">
              <p className="text-xs sm:text-sm text-white font-bold">
                ऑर्डर कैंसिल करने का कारण चुनें / Select Cancellation Reason:
              </p>

              <div role="radiogroup" className="space-y-2">
                {BILINGUAL_CANCEL_REASONS.map((option, idx) => {
                  const isSelected = selectedCancelReason === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      onClick={() => setSelectedCancelReason(option.id)}
                      className={`pointer-events-auto relative z-30 w-full min-h-[54px] px-3.5 py-2.5 rounded-xl border-2 text-left flex items-center gap-3 cursor-pointer touch-manipulation ${
                        isSelected
                          ? 'bg-red-50 border-red-600'
                          : 'bg-white border-[#E7DFD6]'
                      }`}
                    >
                      <span
                        className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          isSelected
                            ? 'border-red-600 bg-red-600 text-white'
                            : 'border-[#B8A99A] bg-white'
                        }`}
                      >
                        {isSelected && (
                          <Check className="w-3 h-3 stroke-[3.5]" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`text-sm font-extrabold leading-snug ${
                            isSelected ? 'text-red-900' : 'text-[#231713]'
                          }`}
                        >
                          {idx + 1}. {option.hindi}
                        </p>
                        <p
                          className={`text-xs italic leading-snug mt-0.5 ${
                            isSelected
                              ? 'text-red-700 font-semibold'
                              : 'text-[#795548]'
                          }`}
                        >
                          ({option.english})
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Clean Text Box shown only when Option 7 ("Other reason") is tapped */}
              {isOtherSelected && (
                <div className="pt-1">
                  <label
                    htmlFor="custom-cancel-reason-input"
                    className="block text-xs font-bold text-white mb-1"
                  >
                    अपना कारण लिखें / Write your reason:
                  </label>
                  <textarea
                    id="custom-cancel-reason-input"
                    rows={2}
                    autoFocus
                    value={customCancelReason}
                    onChange={(e) => setCustomCancelReason(e.target.value)}
                    placeholder="यहाँ अपना कारण लिखें... / Type your own reason here..."
                    className="w-full p-3 rounded-xl bg-white border-2 border-white/50 text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-white"
                  />
                </div>
              )}
            </div>

            {/* Fixed Bottom Action Buttons */}
            <div className="fixed bottom-0 inset-x-0 z-40 w-full bg-[#C2185B] border-t border-white/20 px-2.5 sm:px-5 py-3 box-border shadow-lg">
              <div className="w-full max-w-xl mx-auto flex flex-col gap-2">
                <button
                  type="button"
                  disabled={!selectedCancelReason}
                  onClick={() => handleConfirmCancel(targetOrder)}
                  className="pointer-events-auto relative z-30 w-full min-h-[48px] h-12 px-4 rounded-xl bg-red-600 active:bg-red-700 disabled:bg-red-300 disabled:cursor-not-allowed text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
                >
                  <XCircle className="w-4 h-4 shrink-0" />
                  <span>Confirm Cancellation / ऑर्डर रद्द करें</span>
                </button>
                <button
                  type="button"
                  onClick={closeCancelModal}
                  className="pointer-events-auto relative z-30 w-full min-h-[46px] h-11 px-4 rounded-xl bg-white active:bg-[#EFE7DF] border-2 border-[#D6C9BC] text-[#231713] text-sm font-bold inline-flex items-center justify-center cursor-pointer touch-manipulation"
                >
                  Keep My Order / ऑर्डर रहने दें
                </button>
              </div>
            </div>
          </div>
        );
      })()}
      {/* Fraud-Proof 3-Day Live-Camera Return / Exchange Request Modal */}
      {returnModalState && onSubmitReturnRequest && (
        <ReturnExchangeModal
          order={returnModalState.order}
          products={products}
          hoursRemaining={returnModalState.hoursRemaining}
          triggeredBy={returnModalState.triggeredBy}
          onClose={() => setReturnModalState(null)}
          onMismatchAlert={onReturnMismatchAlert}
          onSubmit={(payload) => {
            onSubmitReturnRequest(payload);
            setReturnModalState(null);
            setReplaceNotice(
              `✅ लाइव क्वालिटी जाँच रिपोर्ट व वीडियो (${payload.orderId}) भेज दी गई है! ओनर की मंज़ूरी के बाद आपका 4-अंकों का पिकअप OTP यहाँ दिखेगा।`
            );
          }}
        />
      )}
      {/* 2-Step Smart Delivery Call Overlay (In-App Internet Call 15s -> Auto Direct SIM Fallback) */}
      {activeDeliveryCallOrder && (
        <BrandedVoiceCallModal
          mode="outgoing"
          callerRole="customer"
          targetRole="delivery"
          targetRiderId={activeDeliveryCallOrder.assignedRiderId}
          calleeDisplayName={
            activeDeliveryCallOrder.assignedRiderName || 'डिलीवरी पार्टनर'
          }
          fallbackPhone={
            activeDeliveryCallOrder.deliveredByRiderMobile ||
            storeSettings.deliverySupportNumber ||
            storeSettings.ownerCallNumber ||
            storeSettings.supportPhone ||
            storeSettings.whatsappNumber ||
            '8077113919'
          }
          order={activeDeliveryCallOrder}
          storeSettings={storeSettings}
          onClose={() => setActiveDeliveryCallOrder(null)}
        />
      )}
    </div>
  );
};
