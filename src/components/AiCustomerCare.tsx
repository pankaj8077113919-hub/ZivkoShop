import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Clock,
  Headphones,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  PhoneCall,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  X,
  XCircle,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  AdminAiDecisionLabel,
  PaymentMethod,
  Product,
  RefundDestination,
  ReplacementRequest,
  StoreComplaint,
  StoreOrder,
  StoreSettings,
} from '../types';
import { AiQueryResponse } from '../utils/storeAiEngine';
import { getOrderTotalRefundAmount } from '../utils/walletManager';
import { ProductVisual } from './ProductVisual';

export interface CareRefundPayload {
  orderId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  productDetails: string;
  amount: number;
  reason: string;
  photoUrl?: string;
  refundDestination?: RefundDestination;
  refundUpiOrBankDetails?: string;
  aiDecision?: AdminAiDecisionLabel;
  aiDecisionReason?: string;
  aiApproved?: boolean;
}

export interface CareReplacementPayload {
  orderId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  itemTitle: string;
  requestedSize: string;
  reason: string;
  amount: number;
  photoUrl?: string;
  aiDecision?: AdminAiDecisionLabel;
  aiDecisionReason?: string;
  aiApproved?: boolean;
}

export interface CareChatMessagePayload {
  message: string;
  customerName: string;
  customerPhone: string;
  customerAddress?: string;
  orderId?: string;
  productDetails?: string;
  amount?: number;
  photoUrl?: string;
}

interface AiCustomerCareProps {
  mode: 'closed' | 'chat' | 'voice';
  onChangeMode: (next: 'closed' | 'chat' | 'voice') => void;
  products: Product[];
  orders: StoreOrder[];
  replacementRequests?: ReplacementRequest[];
  storeSettings: StoreSettings;
  myOrderIds: string[];
  savedMobiles: string[];
  nextOrderNumber: number;
  onOpenProduct: (product: Product) => void;
  onBookOrderFromAi: (order: StoreOrder) => void;
  onCancelOrderFromAi: (orderId: string, reason: string) => void;
  onRegisterComplaint: (complaint: StoreComplaint) => void;
  onSubmitRefundFromCare?: (payload: CareRefundPayload) => string | void;
  onSubmitReplacementFromCare?: (
    payload: CareReplacementPayload
  ) => string | void;
  onCustomerChatMessage?: (payload: CareChatMessagePayload) => void;
  onReturnHome?: () => void;
  onEndCallReturnPrevious?: () => void;
}

interface ChatResolutionChoice {
  orderId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  productDetails: string;
  itemTitle: string;
  amount: number;
  issue: string;
  photoUrl: string;
  inspectionSummary: string;
  resolved?: 'refund' | 'replacement';
}

interface ChatMessage {
  id: string;
  sender: 'ai' | 'user';
  text: string;
  timestamp: string;
  isStreaming?: boolean;
  photoUrl?: string;
  inspectionBadge?: {
    tone: 'amber' | 'red' | 'emerald';
    label: string;
  };
  promptPhotoRetry?: boolean;
  resolutionChoice?: ChatResolutionChoice;
  recommendedProducts?: Product[];
  matchedOrders?: StoreOrder[];
  action?: AiQueryResponse['action'];
}

function normalizeSupportTelHref(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return 'tel:+918077113919';
  if (digits.length === 10) return `tel:+91${digits}`;
  if (digits.startsWith('91') && digits.length === 12) return `tel:+${digits}`;
  return `tel:+${digits}`;
}

function normalizeSupportWhatsappDigits(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '918077113919';
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export const AiCustomerCare: React.FC<AiCustomerCareProps> = ({
  mode,
  onChangeMode,
  products,
  orders,
  replacementRequests = [],
  storeSettings,
  myOrderIds,
  savedMobiles,
  nextOrderNumber,
  onOpenProduct,
  onBookOrderFromAi,
  onCancelOrderFromAi,
  onRegisterComplaint,
  onSubmitRefundFromCare,
  onSubmitReplacementFromCare,
  onCustomerChatMessage,
  onReturnHome,
  onEndCallReturnPrevious,
}) => {
  const shopName = storeSettings.shopName?.trim() || 'ZivkoShop';
  const shopAddress =
    storeSettings.shopAddress?.trim() || 'Kasganj, Uttar Pradesh - 207123';
  const supportPhone =
    storeSettings.supportPhone?.trim() || '+91 8077113919';
  const supportHours =
    storeSettings.supportHours?.trim() || '10:00 AM - 9:00 PM';
  const supportTelHref = normalizeSupportTelHref(supportPhone);
  const supportWhatsappDigits = normalizeSupportWhatsappDigits(
    storeSettings.whatsappNumber || supportPhone
  );
  const latestCustomerOrderId = myOrderIds[0] || '';
  const supportWhatsappHref = `https://wa.me/${supportWhatsappDigits}?text=${encodeURIComponent(
    latestCustomerOrderId
      ? `Namaste ${shopName}, mujhe apne order (${latestCustomerOrderId}) ke bare me help chahiye.`
      : `Namaste ${shopName}, mujhe product / order ke bare me jankari chahiye.`
  )}`;
  const setMode = onChangeMode;
  const callReturnTargetRef = useRef<'closed' | 'chat'>('closed');
  const prevModeRef = useRef<'closed' | 'chat' | 'voice'>(mode);

  // --- CUSTOMER CHAT STATE ---
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome-care',
      sender: 'ai',
      text: `नमस्ते! ${shopName} कस्टमर केयर में आपका स्वागत है। बताइए, हम आपकी क्या मदद कर सकते हैं?`,
      timestamp: new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      }),
    },
  ]);
  const [chatInput, setChatInput] = useState('');
  const [isChatThinking, setIsChatThinking] = useState(false);
  const [activeForm, setActiveForm] = useState<
    null | 'booking' | 'complaint' | 'cancel' | 'refund' | 'replacement'
  >(null);

  // In-chat Order Booking form state
  const [bookingProductId, setBookingProductId] = useState<string>(
    products[0]?.id || ''
  );
  const [bookingName, setBookingName] = useState('');
  const [bookingMobile, setBookingMobile] = useState(savedMobiles[0] || '');
  const [bookingAddress, setBookingAddress] = useState('');
  const [bookingPincode, setBookingPincode] = useState('');
  const [bookingPayment, setBookingPayment] = useState<PaymentMethod>('COD');

  // In-chat Complaint form state
  const [cmpName, setCmpName] = useState('');
  const [cmpMobile, setCmpMobile] = useState(savedMobiles[0] || '');
  const [cmpOrderId, setCmpOrderId] = useState(myOrderIds[0] || '');
  const [cmpIssue, setCmpIssue] = useState('');

  // In-chat Cancel form state
  const [cancelOrderIdInput, setCancelOrderIdInput] = useState(
    myOrderIds[0] || ''
  );
  const [cancelReasonInput, setCancelReasonInput] = useState(
    'गलती से ऑर्डर हो गया (Ordered by mistake)'
  );

  // In-chat Return / Refund form state
  const [refundOrderId, setRefundOrderId] = useState(myOrderIds[0] || '');
  const [refundName, setRefundName] = useState('');
  const [refundMobile, setRefundMobile] = useState(savedMobiles[0] || '');
  const [refundReason, setRefundReason] = useState(
    'प्रोडक्ट पसंद नहीं आया / रिटर्न चाहिए (Return & Refund)'
  );
  const [refundDestination, setRefundDestination] =
    useState<RefundDestination>('bank_upi');
  const [refundUpiOrBankDetails, setRefundUpiOrBankDetails] = useState('');
  const [refundPhoto, setRefundPhoto] = useState<string | undefined>(undefined);

  // In-chat Replacement Booking form state
  const [repOrderId, setRepOrderId] = useState(myOrderIds[0] || '');
  const [repName, setRepName] = useState('');
  const [repMobile, setRepMobile] = useState(savedMobiles[0] || '');
  const [repSize, setRepSize] = useState('');
  const [repReason, setRepReason] = useState(
    'साइज़ छोटा/बड़ा है — रिप्लेसमेंट चाहिए (Size Exchange)'
  );
  const [repPhoto, setRepPhoto] = useState<string | undefined>(undefined);
  const [isEvaluatingClaim, setIsEvaluatingClaim] = useState(false);

  // --- BLINKIT-STYLE PHOTO UPLOAD & STRICT DAMAGE INSPECTION STATE ---
  const [pendingChatPhoto, setPendingChatPhoto] = useState<string | null>(null);
  const [showPhotoPickerMenu, setShowPhotoPickerMenu] = useState(false);
  const [isInspectingPhoto, setIsInspectingPhoto] = useState(false);
  const [lastComplaintContext, setLastComplaintContext] = useState('');
  const [selectedClaimOrderId, setSelectedClaimOrderId] = useState(
    myOrderIds[0] || ''
  );
  const [pendingResolution, setPendingResolution] = useState<{
    messageId: string;
    choice: ChatResolutionChoice;
  } | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);

  const customerOrders = orders.filter(
    (o) =>
      myOrderIds.includes(o.orderId) ||
      savedMobiles.includes(o.customerMobile.replace(/\D/g, '').slice(-10))
  );

  const evaluateClaimOnServer = async (params: {
    requestType: 'refund' | 'replacement';
    orderId: string;
    customerName: string;
    productDetails: string;
    amount: number;
    reason: string;
    requestedSize?: string;
    photoUrl?: string;
  }): Promise<
    | {
        ok: true;
        decision: AdminAiDecisionLabel;
        approved: boolean;
        adminSummary: string;
        customerMessageHindi: string;
      }
    | { ok: false; error: string }
  > => {
    try {
      const response = await fetch('/api/gemini/evaluate-return-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...params,
          policyText:
            storeSettings.returnPolicy ||
            `${storeSettings.replacementDays || 7}-Day Easy Replacement`,
        }),
      });
      const json = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        data?: {
          decision?: AdminAiDecisionLabel;
          approved?: boolean;
          adminSummary?: string;
          customerMessageHindi?: string;
        };
      } | null;

      if (!response.ok || !json?.ok || !json.data?.decision) {
        return {
          ok: false,
          error:
            json?.error ||
            'Could not verify this request right now. Please try again shortly.',
        };
      }

      return {
        ok: true,
        decision: json.data.decision,
        approved: Boolean(json.data.approved),
        adminSummary: json.data.adminSummary || '',
        customerMessageHindi: json.data.customerMessageHindi || '',
      };
    } catch {
      return {
        ok: false,
        error: 'Network error while reviewing your request. Please try again.',
      };
    }
  };

  const compressCarePhoto = (
    file: File,
    onDone: (dataUrl: string) => void
  ) => {
    const reader = new FileReader();
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) return;
      const img = new Image();
      img.onload = () => {
        const maxDim = 480;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          onDone(src);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        onDone(canvas.toDataURL('image/jpeg', 0.62));
      };
      img.onerror = () => onDone(src);
      img.src = src;
    };
    reader.readAsDataURL(file);
  };

  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (mode === 'chat' && chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [
    messages,
    activeForm,
    mode,
    isInspectingPhoto,
    isChatThinking,
    pendingChatPhoto,
  ]);

  useEffect(() => {
    if (mode === 'voice' && prevModeRef.current === 'closed') {
      callReturnTargetRef.current = 'closed';
    }
    prevModeRef.current = mode;
  }, [mode]);

  const handleExitToHome = useCallback(() => {
    setActiveForm(null);
    setShowPhotoPickerMenu(false);
    callReturnTargetRef.current = 'closed';
    setMode('closed');
    onReturnHome?.();
  }, [onReturnHome, setMode]);

  const closeDirectSupport = useCallback(() => {
    const returnTo = callReturnTargetRef.current;
    callReturnTargetRef.current = 'closed';
    if (returnTo === 'chat') {
      setMode('chat');
    } else {
      setMode('closed');
      onEndCallReturnPrevious?.();
    }
  }, [onEndCallReturnPrevious, setMode]);

  useEffect(() => {
    if (mode === 'closed') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleExitToHome();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, handleExitToHome]);

  const handleChooseResolution = (
    messageId: string,
    choice: ChatResolutionChoice,
    selectedOption: 'refund' | 'replacement'
  ) => {
    if (choice.resolved) return;

    const nowTime = new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });

    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId && m.resolutionChoice
          ? {
              ...m,
              resolutionChoice: {
                ...m.resolutionChoice,
                resolved: selectedOption,
              },
            }
          : m
      )
    );
    setPendingResolution(null);

    if (selectedOption === 'refund') {
      const returnedTicket = onSubmitRefundFromCare?.({
        orderId: choice.orderId,
        customerName: choice.customerName,
        customerPhone: choice.customerPhone,
        customerAddress: choice.customerAddress,
        productDetails: choice.productDetails,
        amount: choice.amount,
        reason: choice.issue,
        photoUrl: choice.photoUrl,
        aiDecision: 'Approved — Refund',
        aiDecisionReason: choice.inspectionSummary,
        aiApproved: true,
      });
      const ticketId =
        typeof returnedTicket === 'string' && returnedTicket.trim()
          ? returnedTicket.trim()
          : `#REF${String(Date.now()).slice(-5)}`;

      setMessages((prev) => [
        ...prev,
        {
          id: `res-ref-${Date.now()}`,
          sender: 'ai',
          timestamp: nowTime,
          inspectionBadge: {
            tone: 'emerald',
            label: `Refund Initiated • Ticket ${ticketId}`,
          },
          text: `✅ **आपका रिफंड शुरू कर दिया गया है! (Refund Initiated)**\n• Ticket ID: **${ticketId}**\n• Order ID: **${choice.orderId}**\n• सामान: ${choice.productDetails}${
            choice.amount > 0 ? `\n• रिफंड राशि: **${formatINR(choice.amount)}**` : ''
          }\n• My Orders स्टेटस: **Refund Initiated** ✅\n• रिफंड नियम: **रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पैसा वापस (Refund) कर दिया जाएगा।** (सीधे बैंक / UPI खाते में या ऐप वॉलेट में तुरंत रिफंड)\n\nआपके "My Orders" सेक्शन में स्टेटस तुरंत अपडेट हो गया है और स्टोर टीम को सूचना भेज दी गई है।`,
        },
      ]);
      return;
    }

    const returnedRepTicket = onSubmitReplacementFromCare?.({
      orderId: choice.orderId,
      customerName: choice.customerName,
      customerPhone: choice.customerPhone,
      customerAddress: choice.customerAddress,
      itemTitle: choice.itemTitle,
      requestedSize: '',
      reason: choice.issue,
      amount: choice.amount,
      photoUrl: choice.photoUrl,
      aiDecision: 'Approved — Replacement',
      aiDecisionReason: choice.inspectionSummary,
      aiApproved: true,
    });
    const repTicketId =
      typeof returnedRepTicket === 'string' && returnedRepTicket.trim()
        ? returnedRepTicket.trim()
        : `#REP${String(Date.now()).slice(-6)}`;

    setMessages((prev) => [
      ...prev,
      {
        id: `res-rep-${Date.now()}`,
        sender: 'ai',
        timestamp: nowTime,
        inspectionBadge: {
          tone: 'emerald',
          label: `Replacement Ordered • Ticket ${repTicketId}`,
        },
        text: `✅ **आपका नया रिप्लेसमेंट पीस बुक हो गया है! (Replacement Ordered)**\n• Ticket ID: **${repTicketId}**\n• Order ID: **${choice.orderId}**\n• नया पीस: ${choice.itemTitle}\n• My Orders स्टेटस: **Replacement Ordered** ✅\n\nआपके "My Orders" सेक्शन में स्टेटस तुरंत अपडेट हो गया है। हमारा डिलीवरी पार्टनर जल्द ही नया पीस लेकर आएगा और खराब पीस वापस लेगा।`,
      },
    ]);
  };

  const resolveOrderForDamagePhoto = (captionText: string): StoreOrder | null => {
    const idMatch = /#?([A-Z]{2,6}\d{3,8})/i.exec(captionText);
    if (idMatch) {
      const needle = idMatch[1].toUpperCase();
      const found = orders.find((o) =>
        o.orderId.replace(/^#/, '').toUpperCase().includes(needle)
      );
      if (found) return found;
    }
    if (selectedClaimOrderId) {
      const found = orders.find(
        (o) =>
          o.orderId.replace(/^#/, '').toLowerCase() ===
          selectedClaimOrderId.replace(/^#/, '').toLowerCase()
      );
      if (found) return found;
    }
    return customerOrders[0] || orders[0] || null;
  };

  const handleSendChatPhoto = async (
    photoDataUrl: string,
    captionText: string
  ) => {
    if (isInspectingPhoto) return;
    const cleanCaption = captionText.trim();
    const nowTime = new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });

    const matchedOrder = resolveOrderForDamagePhoto(cleanCaption);
    const orderIdFormatted = matchedOrder?.orderId || selectedClaimOrderId || '#GENERAL';
    const productDetails = matchedOrder
      ? matchedOrder.items
          .map(
            (i) =>
              `${i.title}${i.selectedSize ? ` (${i.selectedSize})` : ''} × ${i.quantity}`
          )
          .join(', ')
      : 'Reported Product';
    const itemTitle =
      matchedOrder?.items?.[0]?.title || `Order ${orderIdFormatted} Item`;
    const customerName = matchedOrder?.customerName || 'Customer';
    const customerPhone =
      matchedOrder?.customerMobile || savedMobiles[0] || '0000000000';
    const customerAddress = matchedOrder
      ? `${matchedOrder.address}, ${matchedOrder.cityState} - ${matchedOrder.pincode}`
      : 'Customer chat upload';
    const amount = matchedOrder?.grandTotal || 0;
    const issueSummary =
      cleanCaption ||
      lastComplaintContext ||
      'Customer reported damaged or wrong item with photo proof';

    setShowPhotoPickerMenu(false);
    setPendingChatPhoto(null);
    setChatInput('');
    setActiveForm(null);

    const userPhotoMsg: ChatMessage = {
      id: `u-photo-${Date.now()}`,
      sender: 'user',
      text:
        cleanCaption ||
        `📷 पूरे प्रोडक्ट की फ़ोटो भेजी (${orderIdFormatted})`,
      photoUrl: photoDataUrl,
      timestamp: nowTime,
    };

    window.setTimeout(() => {
      onCustomerChatMessage?.({
        message: cleanCaption
          ? `📷 [Photo Uploaded] ${cleanCaption}`
          : `📷 Customer uploaded item photo (${orderIdFormatted})`,
        customerName,
        customerPhone,
        customerAddress,
        orderId: orderIdFormatted,
        productDetails,
        amount,
        photoUrl: photoDataUrl,
      });
    }, 0);
    const pendingInspectId = `a-photo-live-${Date.now() + 1}`;
    const instantAckMsg: ChatMessage = {
      id: pendingInspectId,
      sender: 'ai',
      timestamp: nowTime,
      isStreaming: true,
      inspectionBadge: {
        tone: 'amber',
        label: 'Checking Full Item Photo...',
      },
      text: '📷 फ़ोटो मिल गई है! पूरे प्रोडक्ट और डैमेज की तुरंत जाँच कर रहे हैं...',
    };
    setMessages((prev) => [...prev, userPhotoMsg, instantAckMsg]);
    setIsInspectingPhoto(true);

    const replaceInspectBubble = (next: Partial<ChatMessage>) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === pendingInspectId
            ? { ...m, ...next, isStreaming: false }
            : m
        )
      );
    };

    const photoTimeoutController = new AbortController();
    const photoTimeoutId = window.setTimeout(
      () => photoTimeoutController.abort(),
      14000
    );

    try {
      const firstOrderedItem = matchedOrder?.items?.[0];
      const matchedCatalogProd = firstOrderedItem
        ? products.find((p) => p.id === firstOrderedItem.productId)
        : undefined;
      const orderedRefPhoto =
        firstOrderedItem?.image ||
        matchedCatalogProd?.image ||
        matchedCatalogProd?.images?.[0] ||
        '';
      const res = await fetch('/api/gemini/inspect-damage-photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: photoTimeoutController.signal,
        body: JSON.stringify({
          photoUrl: photoDataUrl,
          orderedProductImage: orderedRefPhoto || undefined,
          complaintText: issueSummary,
          orderId: matchedOrder?.orderId || '',
          productDetails,
          itemTitle: firstOrderedItem?.title || '',
          brand: firstOrderedItem?.brand || matchedCatalogProd?.brand || '',
          orderedColor: firstOrderedItem?.selectedColor || '',
          orderedSize: firstOrderedItem?.selectedSize || '',
          orderedPrice: firstOrderedItem?.unitPrice || matchedOrder?.grandTotal || 0,
        }),
      });
      window.clearTimeout(photoTimeoutId);
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        data?: {
          fullItemVisible?: boolean;
          isClearAndUnblurred?: boolean;
          hasGenuineDamageOrWrongItem?: boolean;
          verdict?: 'photo_rejected' | 'claim_rejected' | 'damage_confirmed';
          inspectionSummary?: string;
          customerReply?: string;
        };
      } | null;

      const replyTime = new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      });

      if (!res.ok || !json?.ok || !json.data?.verdict) {
        replaceInspectBubble({
          timestamp: replyTime,
          inspectionBadge: {
            tone: 'amber',
            label: 'Verification Unavailable',
          },
          text: `⚠️ ${
            json?.error ||
            'अभी फ़ोटो जाँचने में समस्या आई। कृपया थोड़ी देर बाद दोबारा कोशिश करें।'
          }`,
          promptPhotoRetry: true,
        });
        return;
      }

      const { verdict, inspectionSummary = '', customerReply = '' } = json.data;

      if (verdict === 'photo_rejected') {
        replaceInspectBubble({
          timestamp: replyTime,
          inspectionBadge: {
            tone: 'amber',
            label: 'Full Item Photo Required',
          },
          text: customerReply,
          promptPhotoRetry: true,
        });
        return;
      }

      if (verdict === 'claim_rejected') {
        replaceInspectBubble({
          timestamp: replyTime,
          inspectionBadge: {
            tone: 'red',
            label: 'Return Request Rejected — Item Intact',
          },
          text: customerReply,
        });
        // Fire Admin Panel + Telegram + EmailJS alerts in background without blocking chat
        window.setTimeout(() => {
          onSubmitRefundFromCare?.({
            orderId: orderIdFormatted,
            customerName,
            customerPhone,
            customerAddress,
            productDetails,
            amount,
            reason: issueSummary,
            photoUrl: photoDataUrl,
            aiDecision: 'Rejected',
            aiDecisionReason:
              inspectionSummary ||
              'Full item inspected and appears undamaged / intact.',
            aiApproved: false,
          });
        }, 0);
        return;
      }

      // verdict === 'damage_confirmed' -> Show Refund vs Replace buttons right in chat!
      const choicePayload: ChatResolutionChoice = {
        orderId: orderIdFormatted,
        customerName,
        customerPhone,
        customerAddress,
        productDetails,
        itemTitle,
        amount,
        issue: issueSummary,
        photoUrl: photoDataUrl,
        inspectionSummary:
          inspectionSummary || 'Damage or wrong item confirmed via photo.',
      };

      setPendingResolution({
        messageId: pendingInspectId,
        choice: choicePayload,
      });

      replaceInspectBubble({
        timestamp: replyTime,
        inspectionBadge: {
          tone: 'emerald',
          label: `Damage Verified ✓ • ${orderIdFormatted}`,
        },
        text: customerReply,
        resolutionChoice: choicePayload,
      });
    } catch {
      replaceInspectBubble({
        timestamp: new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        inspectionBadge: {
          tone: 'amber',
          label: 'Verification Timed Out',
        },
        text: '⚠️ फ़ोटो जाँचने में समय ज़्यादा लग गया। कृपया दोबारा साफ फ़ोटो भेजें।',
        promptPhotoRetry: true,
      });
    } finally {
      window.clearTimeout(photoTimeoutId);
      setIsInspectingPhoto(false);
    }
  };

  const triggerChatAction = (
    resolvedAction: AiQueryResponse['action'] | undefined,
    cleanText: string,
    recommendedProducts: Product[]
  ) => {
    const latestOrder = customerOrders[0];
    if (resolvedAction === 'request_damage_photo') {
      setLastComplaintContext(cleanText);
      if (latestOrder) {
        setSelectedClaimOrderId(latestOrder.orderId);
      }
      setActiveForm(null);
    } else if (resolvedAction === 'open_booking') {
      if (recommendedProducts[0]) {
        setBookingProductId(recommendedProducts[0].id);
      } else if (!bookingProductId && products[0]) {
        setBookingProductId(products[0].id);
      }
      setActiveForm('booking');
    } else if (resolvedAction === 'open_complaint') {
      setActiveForm('complaint');
    } else if (resolvedAction === 'open_cancel') {
      const cancellable = customerOrders.find(
        (o) => o.status === 'Order Placed' || o.status === 'Packed'
      );
      if (cancellable) {
        setCancelOrderIdInput(cancellable.orderId);
      }
      setActiveForm('cancel');
    } else if (resolvedAction === 'open_refund') {
      if (latestOrder) {
        setRefundOrderId(latestOrder.orderId);
        if (!refundName) setRefundName(latestOrder.customerName);
        if (!refundMobile) setRefundMobile(latestOrder.customerMobile);
      }
      setActiveForm('refund');
    } else if (resolvedAction === 'open_replacement') {
      if (latestOrder) {
        setRepOrderId(latestOrder.orderId);
        if (!repName) setRepName(latestOrder.customerName);
        if (!repMobile) setRepMobile(latestOrder.customerMobile);
      }
      setActiveForm('replacement');
    }
  };

  // 0-Millisecond Local Fast-Path for common greetings, live order lookups, delivery rules & quick-action buttons
  const tryInstantLocalReply = (
    clean: string
  ): {
    text: string;
    recommendedProducts?: Product[];
    action?: AiQueryResponse['action'];
  } | null => {
    const q = clean.toLowerCase();
    const freeAbove = storeSettings.freeDeliveryThreshold ?? 499;
    const delFee = storeSettings.allDeliveryFree
      ? 0
      : (storeSettings.deliveryFee ?? 40);
    const codEnabled = storeSettings.codEnabled !== false;
    const upiEnabled = storeSettings.upiEnabled !== false;

    // 1. Instant Greeting (matches Hindi / Hinglish / English)
    if (
      /^(hi+|hello+|hey+|hii+|namaste|namaskar|ram ram|good morning|good afternoon|good evening|नमस्ते|नमस्कार|हेलो|हाय|प्रणाम|राम राम)[!.\s]*$/i.test(
        clean
      )
    ) {
      const hasDevanagari = /[\u0900-\u097F]/.test(clean);
      const isEnglish = /^(hi+|hello+|hey+|hii+|good )/i.test(clean);
      return {
        text: hasDevanagari
          ? `नमस्ते! ${shopName} कस्टमर केयर में आपका स्वागत है। बताइए, हम आपकी क्या मदद कर सकते हैं?`
          : isEnglish
            ? `Hello! Welcome to ${shopName} Support. How can we help you today — checking an order, sizing advice, or a return/exchange?`
            : `Namaste! ${shopName} Customer Care mein aapka swagat hai. Bataiye, hum aapki kya madad kar sakte hain?`,
      };
    }

    // 2. Instant Damaged / Wrong Item quick chip or direct report -> open Camera / Gallery immediately
    if (
      /^(मुझे खराब या गलत सामान मिला है \(damaged \/ wrong item\)|damaged item|wrong item|खराब सामान|गलत सामान)$/i.test(
        clean
      )
    ) {
      return {
        text: `अरे जी, यह सुनकर बहुत खेद हुआ! 🙏 आप बिल्कुल चिंता मत कीजिए — बस नीचे कैमरा या गैलरी बटन से पूरे प्रोडक्ट की एक साफ फ़ोटो भेज दीजिए, मैं अभी जाँच करके तुरंत Refund या नया पीस (Replacement) करवा दूँगा।`,
        action: 'request_damage_photo',
      };
    }

    // 3. Instant Live Order Status / Tracking Lookup
    const orderIdMatch = /#?([A-Z]{2,6}\d{3,8})/i.exec(clean);
    const isDirectTrackAsk =
      /^(मेरा ऑर्डर कहाँ है ट्रैक करें|track my order|track order|order status|mera order kahan hai|मेरा ऑर्डर ट्रैक करें)$/i.test(
        clean
      ) || Boolean(orderIdMatch && clean.length <= 36);
    if (isDirectTrackAsk) {
      const matched = orderIdMatch
        ? orders.filter((o) =>
            o.orderId
              .replace(/^#/, '')
              .toUpperCase()
              .includes(orderIdMatch[1].toUpperCase())
          )
        : customerOrders;
      if (matched.length > 0) {
        const top = matched[0];
        const itemsLine = top.items
          .map(
            (i) =>
              `${i.title}${i.selectedSize ? ` (${i.selectedSize})` : ''} × ${i.quantity}`
          )
          .join(', ');
        return {
          text: `जी बिल्कुल! आपके ऑर्डर ${top.orderId} का लाइव स्टेटस अभी "${top.status}" है। सामान: ${itemsLine} — कुल राशि ${formatINR(top.grandTotal)} (${top.paymentMethod})${
            top.trackingLocationNote ? ` · अपडेट: ${top.trackingLocationNote}` : ''
          }। कुछ और जानना हो तो बताइए!`,
        };
      }
      return {
        text: `इस फोन पर अभी कोई एक्टिव ऑर्डर लिंक नहीं दिख रहा जी। कृपया अपना Order ID (जैसे #PMM1001) या रजिस्टर्ड 10-अंकों का मोबाइल नंबर बता दीजिए, मैं अभी चेक कर देता हूँ!`,
      };
    }

    // 4. Instant Delivery & COD policy check
    if (
      /^(डिलीवरी चार्ज और cod की जानकारी दें|delivery charge|cod available\??|free delivery\??|delivery kitna hai\??)$/i.test(
        clean
      )
    ) {
      return {
        text: `जी बिल्कुल! ${formatINR(freeAbove)} या उससे ऊपर के ऑर्डर पर होम डिलीवरी बिल्कुल FREE है (उससे कम ऑर्डर पर सिर्फ ${formatINR(delFee)} चार्ज लगता है)। पेमेंट के लिए ${
          codEnabled ? 'Cash on Delivery (COD)' : 'ऑनलाइन पेमेंट'
        }${upiEnabled ? ' और UPI Online दोनों' : ''} उपलब्ध हैं!`,
      };
    }

    // 5. Instant Quick-Action Chips (Best Offers, Book, Cancel, Refund, Replacement, Complaint)
    if (
      clean === 'बेस्ट ऑफर और सस्ते प्रोडक्ट्स दिखाएं' ||
      /^(best offers|show offers|top deals)$/i.test(clean)
    ) {
      const deals = products
        .filter((p) => p.inStock)
        .slice()
        .sort((a, b) => (b.discountPercent || 0) - (a.discountPercent || 0))
        .slice(0, 3);
      return {
        text:
          deals.length > 0
            ? `यह देखिए जी, आज हमारे स्टोर के सबसे बढ़िया डिस्काउंट वाले प्रोडक्ट्स! किसी का भी साइज़ या कपड़ा जानना हो तो पूछिए, या सीधे 'ऑर्डर बुक करें' दबाकर मंगा लीजिए:`
            : `अभी नए ऑफर अपडेट हो रहे हैं जी — बताइए आपको किस कैटेगरी या बजट में सामान चाहिए?`,
        recommendedProducts: deals,
      };
    }
    if (clean === 'मुझे नया ऑर्डर बुक करना है') {
      return {
        text: `जी बिल्कुल! नीचे अपना पसंदीदा प्रोडक्ट चुनकर नाम, मोबाइल और पता भर दीजिए — आपका ऑर्डर तुरंत कन्फर्म हो जाएगा।`,
        action: 'open_booking',
      };
    }
    if (clean === 'मेरा ऑर्डर कैंसिल करना है') {
      return {
        text: `कोई बात नहीं जी, नीचे अपना Order ID और कारण चुनकर 1 टैप में ऑर्डर कैंसिल कर सकते हैं:`,
        action: 'open_cancel',
      };
    }
    if (clean === 'मुझे रिटर्न और रिफंड चाहिए') {
      return {
        text: `जी बिल्कुल, नीचे अपना Order ID और कारण भर दीजिए (अगर सामान खराब या गलत है तो बस कैमरा आइकन से फ़ोटो भेज दीजिए, वह और तेज़ होता है!):`,
        action: 'open_refund',
      };
    }
    if (clean === 'मुझे प्रोडक्ट रिप्लेसमेंट बुक करना है') {
      return {
        text: `जी बिल्कुल! नीचे अपना Order ID और नया साइज़/कारण लिखकर तुरंत रिप्लेसमेंट बुक कर दीजिए:`,
        action: 'open_replacement',
      };
    }
    if (clean === 'मुझे शिकायत दर्ज करनी है') {
      return {
        text: `बताइए जी क्या परेशानी आई — नीचे अपना नाम, नंबर और बात लिख दीजिए, आपकी शिकायत तुरंत #CMP टिकट के साथ दर्ज हो जाएगी।`,
        action: 'open_complaint',
      };
    }
    if (q.length === 0) return null;
    return null;
  };

  const appendAiReply = async (userText: string) => {
    const clean = userText.trim();
    if (!clean || isChatThinking) return;
    const nowTime = new Date().toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
    });

    // Fire background EmailJS + Telegram alert immediately on every Customer Care chat message
    const matchedChatOrder = resolveOrderForDamagePhoto(clean);
    const mobileInMsg = /(\d{10})/.exec(clean.replace(/\s+/g, ''))?.[1];
    window.setTimeout(() => {
      onCustomerChatMessage?.({
        message: clean,
        customerName: matchedChatOrder?.customerName || 'Customer',
        customerPhone:
          mobileInMsg ||
          matchedChatOrder?.customerMobile ||
          savedMobiles[0] ||
          '',
        customerAddress: matchedChatOrder
          ? `${matchedChatOrder.address}, ${matchedChatOrder.cityState} - ${matchedChatOrder.pincode}`
          : '',
        orderId: matchedChatOrder?.orderId || selectedClaimOrderId || undefined,
        productDetails: matchedChatOrder
          ? matchedChatOrder.items
              .map(
                (i) =>
                  `${i.title}${i.selectedSize ? ` (${i.selectedSize})` : ''} × ${i.quantity}`
              )
              .join(', ')
          : `Customer Care Chat Message: "${clean}"`,
        amount: matchedChatOrder?.grandTotal || 0,
      });
    }, 0);

    // 1. Instant typed resolution after damage confirmation (0ms)
    if (pendingResolution && !pendingResolution.choice.resolved) {
      const wantsRefund =
        /refund|money back|paisa wapas|paise wapas|return money|पैसे वापस|रिफंड/i.test(
          clean
        );
      const wantsReplace =
        /replace|new piece|replacement|exchange|badal|naya piece|बदल|नया पीस|रिप्लेस/i.test(
          clean
        );
      if (wantsRefund || wantsReplace) {
        const userMsg: ChatMessage = {
          id: `u-${Date.now()}`,
          sender: 'user',
          text: clean,
          timestamp: nowTime,
        };
        setMessages((prev) => [...prev, userMsg]);
        handleChooseResolution(
          pendingResolution.messageId,
          pendingResolution.choice,
          wantsRefund && !wantsReplace ? 'refund' : 'replacement'
        );
        return;
      }
    }

    const mentionedOrderMatch = /#?([A-Z]{2,6}\d{3,8})/i.exec(clean);
    if (mentionedOrderMatch) {
      const needle = mentionedOrderMatch[1].toUpperCase();
      const found = orders.find((o) =>
        o.orderId.replace(/^#/, '').toUpperCase().includes(needle)
      );
      if (found) setSelectedClaimOrderId(found.orderId);
    }

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      sender: 'user',
      text: clean,
      timestamp: nowTime,
    };

    // 2. Instant 0-millisecond local fast-path for greetings, live tracking, delivery info & quick chips
    const instantLocal = tryInstantLocalReply(clean);
    if (instantLocal) {
      const aiMsg: ChatMessage = {
        id: `a-fast-${Date.now() + 1}`,
        sender: 'ai',
        text: instantLocal.text,
        timestamp: nowTime,
        recommendedProducts: instantLocal.recommendedProducts,
        action: instantLocal.action,
        promptPhotoRetry: instantLocal.action === 'request_damage_photo',
      };
      setMessages((prev) => [...prev, userMsg, aiMsg]);
      triggerChatAction(
        instantLocal.action,
        clean,
        instantLocal.recommendedProducts || []
      );
      return;
    }

    // 3. Real-Time Token Streaming via Gemini SSE (/api/gemini/customer-care-chat-stream)
    const historySnapshot: { role: 'user' | 'assistant'; text: string }[] =
      messages.slice(-14).map((m) => ({
        role: m.sender === 'user' ? 'user' : 'assistant',
        text: m.text,
      }));

    const streamMsgId = `a-stream-${Date.now() + 1}`;
    const streamingPlaceholder: ChatMessage = {
      id: streamMsgId,
      sender: 'ai',
      text: '',
      timestamp: nowTime,
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMsg, streamingPlaceholder]);
    setIsChatThinking(true);

    const streamController = new AbortController();
    const streamTimeoutId = window.setTimeout(
      () => streamController.abort(),
      8000
    );

    try {
      const sortedCatalog = products
        .slice()
        .sort(
          (a, b) =>
            Number(b.inStock) - Number(a.inStock) ||
            Number(Boolean(b.isBestseller || b.isHotDeal)) -
              Number(Boolean(a.isBestseller || a.isHotDeal)) ||
            (b.discountPercent || 0) - (a.discountPercent || 0)
        )
        .slice(0, 45)
        .map((p) => ({
          id: p.id,
          title: p.title,
          brand: p.brand,
          category: p.primaryCategory,
          price: p.price,
          mrp: p.mrp,
          discountPercent: p.discountPercent,
          inStock: p.inStock,
          sizes: p.sizes,
          colors: (p.colors || []).map((c) => c.name),
          fabric: p.specifications?.fabric || '',
          fit: p.specifications?.fit || '',
        }));

      const mobileMatch = /(\d{10})/.exec(clean.replace(/\s+/g, ''));
      const relevantOrdersMap = new Map<string, StoreOrder>();
      for (const o of orders) {
        const isMine =
          myOrderIds.includes(o.orderId) ||
          savedMobiles.includes(o.customerMobile.replace(/\D/g, '').slice(-10));
        const matchesId =
          mentionedOrderMatch &&
          o.orderId
            .replace(/^#/, '')
            .toUpperCase()
            .includes(mentionedOrderMatch[1].toUpperCase());
        const matchesMob =
          mobileMatch &&
          o.customerMobile.replace(/\D/g, '').slice(-10) === mobileMatch[1];
        if (isMine || matchesId || matchesMob) {
          relevantOrdersMap.set(o.orderId, o);
        }
      }
      const relevantOrders = Array.from(relevantOrdersMap.values())
        .slice(0, 8)
        .map((o) => {
          const rr = o.returnRequest;
          const li = rr?.liveInspection;
          const returnSummary = rr
            ? [
                `${rr.requestType === 'exchange' ? 'Exchange' : 'Return'}(${rr.status})`,
                `Reason:${rr.reason}${rr.subReason ? ` (${rr.subReason})` : ''}`,
                rr.note ? `Note:${rr.note}` : '',
                rr.preferredSize ? `NewSize:${rr.preferredSize}` : '',
                li?.selectedNewColor ? `NewColor:${li.selectedNewColor}` : '',
                rr.refundStatus ? `Refund:${rr.refundStatus}` : '',
                li?.productMatchStatus
                  ? `QualityCheck:${li.productMatchStatus === 'mismatched' ? 'MISMATCH' : 'MATCH'}${li.conditionLabelHindi ? ` (${li.conditionLabelHindi})` : ''}`
                  : '',
              ]
                .filter(Boolean)
                .join(' · ')
            : '';

          return {
            orderId: o.orderId,
            status: o.status,
            grandTotal: o.grandTotal,
            paymentMethod: o.paymentMethod,
            paymentStatus:
              o.paymentStatus === 'Paid' || Boolean(o.utrNumber || o.razorpayPaymentId)
                ? 'Paid / Payment Verified'
                : o.paymentMethod === 'COD'
                  ? 'Cash on Delivery (COD)'
                  : 'Online / Pending Verification',
            createdAt: o.createdAt,
            trackingLocationNote: o.trackingLocationNote || '',
            itemsText: o.items
              .map(
                (i) =>
                  `${i.brand ? `${i.brand} ` : ''}${i.title}${i.selectedColor ? ` · Color:${i.selectedColor}` : ''}${i.selectedSize ? ` · Size:${i.selectedSize}` : ''} × ${i.quantity} (₹${i.unitPrice})`
              )
              .join(', '),
            returnSummary,
          };
        });

      const primaryCustOrder =
        Array.from(relevantOrdersMap.values())[0] || customerOrders[0];
      const customerProfile = {
        name: primaryCustOrder?.customerName || '',
        phone: primaryCustOrder?.customerMobile || savedMobiles[0] || '',
        address: primaryCustOrder
          ? [
              primaryCustOrder.address,
              primaryCustOrder.cityState,
              primaryCustOrder.pincode,
            ]
              .filter(Boolean)
              .join(', ')
          : '',
      };

      const returnHistory = replacementRequests
        .filter(
          (r) =>
            myOrderIds.includes(r.orderId) ||
            savedMobiles.includes((r.customerMobile || '').replace(/\D/g, '').slice(-10))
        )
        .slice(0, 6)
        .map((r) => ({
          ticketId: r.id,
          orderId: r.orderId,
          summary: `${r.itemTitle}${r.requestedSize ? ` -> ${r.requestedSize}` : ''} | Status:${r.status} | Reason:${r.requestedReason}`,
        }));

      const activeCoupons = (storeSettings.coupons || [])
        .filter((c) => c.enabled !== false)
        .slice(0, 6)
        .map((c) => ({
          code: c.code,
          description:
            c.type === 'percent'
              ? `${c.value}% off on min order ₹${c.minOrder}`
              : `₹${c.value} off on min order ₹${c.minOrder}`,
        }));

      const res = await fetch('/api/gemini/customer-care-chat-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: streamController.signal,
        body: JSON.stringify({
          message: clean,
          history: historySnapshot,
          storeContext: {
            shopName,
            supportPhone,
            freeDeliveryThreshold: storeSettings.freeDeliveryThreshold || 499,
            deliveryFee: storeSettings.deliveryFee ?? 40,
            codEnabled: storeSettings.codEnabled !== false,
            upiEnabled: storeSettings.upiEnabled !== false,
            returnPolicy:
              storeSettings.returnPolicy ||
              `${storeSettings.replacementDays || 7}-Day Easy Replacement`,
            coupons: activeCoupons,
          },
          customerProfile,
          catalogSummary: sortedCatalog,
          customerOrders: relevantOrders,
          returnHistory,
        }),
      });

      if (!res.ok || !res.body) {
        const errJson = (await res.json().catch(() => null)) as {
          error?: string;
        } | null;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === streamMsgId
              ? {
                  ...m,
                  isStreaming: false,
                  text: `⚠️ ${
                    errJson?.error ||
                    'अभी जवाब प्राप्त करने में थोड़ी दिक्कत आई। कृपया दोबारा भेजें।'
                  }`,
                }
              : m
          )
        );
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let sseBuffer = '';
      let accumulatedText = '';
      let finalAction: AiQueryResponse['action'] | undefined;
      let finalProductIds: string[] = [];

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        sseBuffer += decoder.decode(value, { stream: true });
        const lines = sseBuffer.split('\n\n');
        sseBuffer = lines.pop() || '';

        for (const block of lines) {
          const dataLine = block
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (!dataLine) continue;
          const payloadStr = dataLine.slice(6).trim();
          if (!payloadStr) continue;
          try {
            const evt = JSON.parse(payloadStr) as {
              delta?: string;
              done?: boolean;
              action?: string;
              recommendedProductIds?: string[];
              error?: string;
            };
            if (evt.delta) {
              accumulatedText += evt.delta;
              const liveText = accumulatedText;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === streamMsgId ? { ...m, text: liveText } : m
                )
              );
            }
            if (evt.error) {
              accumulatedText = accumulatedText || `⚠️ ${evt.error}`;
            }
            if (evt.done) {
              if (evt.action && evt.action !== 'none') {
                finalAction = evt.action as AiQueryResponse['action'];
              }
              if (Array.isArray(evt.recommendedProductIds)) {
                finalProductIds = evt.recommendedProductIds;
              }
            }
          } catch {
            // ignore partial JSON line
          }
        }
      }

      const recommendedProducts = finalProductIds
        .map((id) => products.find((p) => p.id === id))
        .filter((p): p is Product => Boolean(p));

      const finalCleanText =
        accumulatedText.trim() ||
        'जी बताइए, मैं आपकी कैसे मदद कर सकता हूँ?';

      setMessages((prev) =>
        prev.map((m) =>
          m.id === streamMsgId
            ? {
                ...m,
                text: finalCleanText,
                isStreaming: false,
                recommendedProducts:
                  recommendedProducts.length > 0
                    ? recommendedProducts
                    : undefined,
                action: finalAction,
                promptPhotoRetry: finalAction === 'request_damage_photo',
              }
            : m
        )
      );

      triggerChatAction(finalAction, clean, recommendedProducts);
    } catch {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === streamMsgId
            ? {
                ...m,
                isStreaming: false,
                text:
                  m.text.trim() ||
                  '⚠️ कनेक्शन में थोड़ी देरी हो गई। कृपया दोबारा भेजें।',
              }
            : m
        )
      );
    } finally {
      window.clearTimeout(streamTimeoutId);
      setIsChatThinking(false);
    }
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isInspectingPhoto || isChatThinking) return;
    if (pendingChatPhoto) {
      void handleSendChatPhoto(pendingChatPhoto, chatInput);
      return;
    }
    if (!chatInput.trim()) return;
    const q = chatInput.trim();
    setChatInput('');
    void appendAiReply(q);
  };

  const handleChatPhotoFileSelected = (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setShowPhotoPickerMenu(false);
    compressCarePhoto(file, (dataUrl) => {
      setPendingChatPhoto(dataUrl);
    });
  };

  const handleConfirmInChatOrder = (e: React.FormEvent) => {
    e.preventDefault();
    const chosen =
      products.find((p) => p.id === bookingProductId) || products[0];
    const cleanMob = bookingMobile.replace(/\D/g, '').slice(-10);
    const cleanPin = bookingPincode.replace(/\D/g, '').slice(0, 6);
    if (
      !chosen ||
      !bookingName.trim() ||
      cleanMob.length !== 10 ||
      !bookingAddress.trim() ||
      cleanPin.length !== 6
    ) {
      return;
    }

    const prefix =
      (storeSettings.orderIdPrefix || 'PMM')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 8) || 'PMM';
    const orderId = `#${prefix}${nextOrderNumber}`;
    const nowTs = Date.now();
    const createdAt = new Date(nowTs).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const deliveryCharge =
      storeSettings.allDeliveryFree === true ||
      (typeof storeSettings.deliveryFee === 'number' &&
        storeSettings.deliveryFee <= 0) ||
      (storeSettings.freeDeliveryThreshold > 0 &&
        chosen.price >= storeSettings.freeDeliveryThreshold)
        ? 0
        : Math.max(0, storeSettings.deliveryFee ?? 40);
    const codFee =
      bookingPayment === 'COD' ? Math.max(0, storeSettings.codFee || 0) : 0;
    const grandTotal = chosen.price + deliveryCharge + codFee;
    const chosenSize = chosen.sizes[0] || 'Free Size';
    const chosenColor = chosen.colors[0]?.name || 'Standard';
    const thumb =
      chosen.colors?.[0]?.photos?.[0]?.url ||
      chosen.colors?.[0]?.image ||
      chosen.image ||
      chosen.images?.[0];

    const newOrder: StoreOrder = {
      orderId,
      createdAt,
      createdTimestamp: nowTs,
      customerName: bookingName.trim(),
      customerMobile: cleanMob,
      address: bookingAddress.trim(),
      cityState: 'India',
      pincode: cleanPin,
      paymentMethod: bookingPayment,
      utrNumber: '',
      items: [
        {
          id: `${chosen.id}__${chosenSize}__${chosenColor}`,
          productId: chosen.id,
          title: chosen.title,
          brand: chosen.brand,
          image: thumb,
          selectedSize: chosenSize,
          selectedColor: chosenColor,
          quantity: 1,
          unitPrice: chosen.price,
          lineTotal: chosen.price,
        },
      ],
      totalMrp: chosen.mrp || chosen.price,
      totalSavings: Math.max(0, (chosen.mrp || chosen.price) - chosen.price),
      subtotal: chosen.price,
      couponCode: '',
      couponDiscount: 0,
      deliveryCharge,
      codFee,
      grandTotal,
      status: 'Order Placed',
      updatedAt: createdAt,
      whatsappMessage: `New Customer Chat Order ${orderId}\nCustomer: ${bookingName.trim()} (${cleanMob})\nItem: ${chosen.title} (${formatINR(grandTotal)} · ${bookingPayment})\nAddress: ${bookingAddress.trim()}, ${cleanPin}`,
      policySnapshot: storeSettings.returnPolicy,
      orderLocationLabel: `${bookingAddress.trim()}, ${cleanPin}`,
    };

    onBookOrderFromAi(newOrder);
    setActiveForm(null);
    setBookingAddress('');
    setMessages((prev) => [
      ...prev,
      {
        id: `ord-ok-${Date.now()}`,
        sender: 'ai',
        text: `🎉 **बधाई हो! आपका ऑर्डर बुक हो गया है!**\n• Order ID: **${orderId}**\n• प्रोडक्ट: ${chosen.title}\n• कुल राशि: **${formatINR(grandTotal)}** (${bookingPayment})\n• पता: ${bookingAddress.trim()}, ${cleanPin}\n\nआप "My Orders" या इसी चैट में कभी भी स्टेटस ट्रैक कर सकते हैं।`,
        timestamp: new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        }),
        matchedOrders: [newOrder],
      },
    ]);
  };

  const handleConfirmComplaint = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanMob = cmpMobile.replace(/\D/g, '').slice(-10);
    if (!cmpName.trim() || cleanMob.length !== 10 || !cmpIssue.trim()) return;

    const nowTs = Date.now();
    const complaintId = `#CMP${String(nowTs).slice(-5)}`;
    const createdAt = new Date(nowTs).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    const complaint: StoreComplaint = {
      complaintId,
      customerName: cmpName.trim(),
      customerMobile: cleanMob,
      orderId: cmpOrderId.trim() || undefined,
      issue: cmpIssue.trim(),
      channel: 'ai-chat',
      status: 'Open',
      createdAt,
      createdTimestamp: nowTs,
    };

    onRegisterComplaint(complaint);
    setActiveForm(null);
    setCmpIssue('');
    setMessages((prev) => [
      ...prev,
      {
        id: `cmp-ok-${Date.now()}`,
        sender: 'ai',
        text: `✅ **आपकी शिकायत दर्ज हो गई है!**\n• Complaint ID: **${complaintId}**\n• नाम: ${complaint.customerName} (+91 ${complaint.customerMobile})${
          complaint.orderId ? `\n• Order ID: ${complaint.orderId}` : ''
        }\n• समस्या: ${complaint.issue}\n\n${shopName} की टीम जल्द ही आपसे WhatsApp/कॉल पर संपर्क करेगी।`,
        timestamp: new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      },
    ]);
  };

  const handleConfirmInChatCancel = (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = cancelOrderIdInput.trim();
    if (!targetId) return;
    const found = orders.find(
      (o) =>
        o.orderId.replace(/^#/, '').toLowerCase() ===
        targetId.replace(/^#/, '').toLowerCase()
    );
    if (!found) {
      setMessages((prev) => [
        ...prev,
        {
          id: `can-err-${Date.now()}`,
          sender: 'ai',
          text: `❌ ऑर्डर **${targetId}** नहीं मिला। कृपया सही Order ID (जैसे \`#PMM1001\`) जांचकर दोबारा लिखें।`,
          timestamp: new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
      ]);
      return;
    }

    onCancelOrderFromAi(found.orderId, cancelReasonInput);
    setActiveForm(null);
    setMessages((prev) => [
      ...prev,
      {
        id: `can-ok-${Date.now()}`,
        sender: 'ai',
        text: `✅ आपका ऑर्डर **${found.orderId}** सफलतापूर्वक कैंसिल कर दिया गया है।\n• कारण: ${cancelReasonInput}`,
        timestamp: new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      },
    ]);
  };

  const handleConfirmInChatRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isEvaluatingClaim) return;
    const targetId = refundOrderId.trim();
    const matched = orders.find(
      (o) =>
        o.orderId.replace(/^#/, '').toLowerCase() ===
        targetId.replace(/^#/, '').toLowerCase()
    );
    const cleanName = (refundName || matched?.customerName || '').trim();
    const cleanMob = (refundMobile || matched?.customerMobile || '')
      .replace(/\D/g, '')
      .slice(-10);
    if (!targetId || !cleanName || cleanMob.length !== 10 || !refundReason.trim()) {
      return;
    }

    const orderIdFormatted = matched?.orderId || (targetId.startsWith('#') ? targetId : `#${targetId}`);
    const addressText = matched
      ? `${matched.address}, ${matched.cityState} - ${matched.pincode}`
      : 'Address on order record';
    const itemsSummary = matched
      ? matched.items
          .map((i) => `${i.title}${i.selectedSize ? ` (${i.selectedSize})` : ''} × ${i.quantity}`)
          .join(', ')
      : `Return / Refund for ${orderIdFormatted}`;
    const amount = matched ? getOrderTotalRefundAmount(matched) : 0;

    setIsEvaluatingClaim(true);
    const evaluation = await evaluateClaimOnServer({
      requestType: 'refund',
      orderId: orderIdFormatted,
      customerName: cleanName,
      productDetails: itemsSummary,
      amount,
      reason: refundReason.trim(),
      photoUrl: refundPhoto,
    });
    setIsEvaluatingClaim(false);

    if (!evaluation.ok) {
      setMessages((prev) => [
        ...prev,
        {
          id: `ref-err-${Date.now()}`,
          sender: 'ai',
          text: `⚠️ ${evaluation.error}`,
          timestamp: new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
      ]);
      return;
    }

    onSubmitRefundFromCare?.({
      orderId: orderIdFormatted,
      customerName: cleanName,
      customerPhone: cleanMob,
      customerAddress: addressText,
      productDetails: itemsSummary,
      amount,
      reason: refundReason.trim(),
      photoUrl: refundPhoto,
      refundDestination,
      refundUpiOrBankDetails:
        refundDestination === 'bank_upi'
          ? refundUpiOrBankDetails.trim() || undefined
          : undefined,
      aiDecision: evaluation.decision,
      aiDecisionReason: evaluation.adminSummary,
      aiApproved: evaluation.approved,
    });

    const chosenDestText =
      refundDestination === 'wallet'
        ? '⚡ ऐप वॉलेट में तुरंत रिफंड (Instant Wallet Refund)'
        : `🏦 सीधे बैंक / UPI खाते में रिफंड${
            refundUpiOrBankDetails.trim()
              ? ` (${refundUpiOrBankDetails.trim()})`
              : ''
          }`;

    setActiveForm(null);
    setRefundPhoto(undefined);
    const statusLine = evaluation.approved
      ? `✅ **अनुरोध स्वीकृत (${evaluation.decision})**`
      : `❌ **अनुरोध अस्वीकृत (Rejected)**`;
    setMessages((prev) => [
      ...prev,
      {
        id: `ref-ok-${Date.now()}`,
        sender: 'ai',
        text: `${statusLine}\n• Order ID: **${orderIdFormatted}**\n• राशि: **${formatINR(amount)}**\n• रिफंड माध्यम: **${chosenDestText}**\n• कारण: ${refundReason.trim()}${
          refundPhoto ? '\n• 📷 आपकी प्रोडक्ट फ़ोटो जाँच ली गई है।' : ''
        }\n\n${evaluation.customerMessageHindi}${
          evaluation.approved
            ? '\n\n📌 रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पैसा वापस (Refund) कर दिया जाएगा।'
            : ''
        }`,
        timestamp: new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      },
    ]);
  };

  const handleConfirmInChatReplacement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isEvaluatingClaim) return;
    const targetId = repOrderId.trim();
    const matched = orders.find(
      (o) =>
        o.orderId.replace(/^#/, '').toLowerCase() ===
        targetId.replace(/^#/, '').toLowerCase()
    );
    const cleanName = (repName || matched?.customerName || '').trim();
    const cleanMob = (repMobile || matched?.customerMobile || '')
      .replace(/\D/g, '')
      .slice(-10);
    if (!targetId || !cleanName || cleanMob.length !== 10 || !repReason.trim()) {
      return;
    }

    const orderIdFormatted = matched?.orderId || (targetId.startsWith('#') ? targetId : `#${targetId}`);
    const addressText = matched
      ? `${matched.address}, ${matched.cityState} - ${matched.pincode}`
      : 'Address on order record';
    const itemTitle =
      matched?.items?.[0]?.title || `Replacement for ${orderIdFormatted}`;
    const amount = matched ? getOrderTotalRefundAmount(matched) : 0;

    setIsEvaluatingClaim(true);
    const evaluation = await evaluateClaimOnServer({
      requestType: 'replacement',
      orderId: orderIdFormatted,
      customerName: cleanName,
      productDetails: `${itemTitle}${repSize.trim() ? ` (Requested Size: ${repSize.trim()})` : ''}`,
      amount,
      reason: repReason.trim(),
      requestedSize: repSize.trim(),
      photoUrl: repPhoto,
    });
    setIsEvaluatingClaim(false);

    if (!evaluation.ok) {
      setMessages((prev) => [
        ...prev,
        {
          id: `rep-err-${Date.now()}`,
          sender: 'ai',
          text: `⚠️ ${evaluation.error}`,
          timestamp: new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
          }),
        },
      ]);
      return;
    }

    onSubmitReplacementFromCare?.({
      orderId: orderIdFormatted,
      customerName: cleanName,
      customerPhone: cleanMob,
      customerAddress: addressText,
      itemTitle,
      requestedSize: repSize.trim(),
      reason: repReason.trim(),
      amount,
      photoUrl: repPhoto,
      aiDecision: evaluation.decision,
      aiDecisionReason: evaluation.adminSummary,
      aiApproved: evaluation.approved,
    });

    setActiveForm(null);
    setRepSize('');
    setRepPhoto(undefined);
    const statusLine = evaluation.approved
      ? `✅ **रिप्लेसमेंट स्वीकृत (${evaluation.decision})**`
      : `❌ **रिप्लेसमेंट अस्वीकृत (Rejected)**`;
    setMessages((prev) => [
      ...prev,
      {
        id: `rep-ok-${Date.now()}`,
        sender: 'ai',
        text: `${statusLine}\n• Order ID: **${orderIdFormatted}**\n• प्रोडक्ट: ${itemTitle}${
          repSize.trim() ? `\n• नया साइज़/वेरिएंट: ${repSize.trim()}` : ''
        }\n• कारण: ${repReason.trim()}${
          repPhoto ? '\n• 📷 आपकी प्रोडक्ट फ़ोटो जाँच ली गई है।' : ''
        }\n\n${evaluation.customerMessageHindi}`,
        timestamp: new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
        }),
      },
    ]);
  };

  return (
    <>
      {/* FULL-SCREEN CUSTOMER CARE CHAT (Zero overlapping floating pills) */}
      {mode === 'chat' && (
        <div
          role="region"
          aria-label={`${shopName} Customer Care Chat`}
          className="fixed inset-0 z-[80] w-full max-w-full min-h-screen bg-[#D81B60] flex flex-col overflow-x-hidden box-border"
        >
          {/* Deep Dark Pink Sticky Top Bar with Back (← वापस जाएं) & Close (✕) */}
          <div className="sticky top-0 z-30 w-full bg-[#C2185B] text-white border-b border-white/20 px-2.5 sm:px-5 py-2 flex items-center justify-between gap-2 box-border shrink-0">
            <button
              type="button"
              onClick={handleExitToHome}
              aria-label="होम स्क्रीन पर वापस जाएं"
              className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 hover:bg-white/25 active:bg-white/30 border border-white/25 text-white font-bold text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
              <span>वापस जाएं</span>
            </button>

            <div className="min-w-0 flex-1 text-center">
              <p className="font-display font-extrabold text-xs sm:text-sm text-white truncate">
                {shopName} — Customer Care
              </p>
              <a
                href={supportTelHref}
                className="text-[11px] text-emerald-200 hover:text-white font-bold inline-flex items-center justify-center gap-1"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-300 inline-block" />
                <span>हेल्पलाइन: {supportPhone}</span>
              </a>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <a
                href={supportWhatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Chat on WhatsApp"
                title="Chat on WhatsApp"
                className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-2.5 sm:px-3 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-2xs cursor-pointer touch-manipulation"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">WhatsApp</span>
              </a>
              <a
                href={supportTelHref}
                aria-label={`Call Customer Care ${supportPhone}`}
                title={`Call ${supportPhone}`}
                className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-2.5 sm:px-3 rounded-xl bg-white hover:bg-pink-50 active:bg-pink-100 text-[#D81B60] text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-2xs cursor-pointer touch-manipulation"
              >
                <PhoneCall className="w-4 h-4 shrink-0" />
                <span className="hidden xs:inline sm:inline">कॉल करें</span>
              </a>
              <button
                type="button"
                onClick={handleExitToHome}
                aria-label="चैट बंद करें और होम पर जाएं"
                title="Close & Return to Home"
                className="pointer-events-auto relative z-30 min-w-[44px] min-h-[44px] w-11 h-11 rounded-xl bg-white/15 hover:bg-white/25 active:bg-white/30 border border-white/25 text-white inline-flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Quick Hindi Action Chips */}
          <div className="w-full bg-[#C2185B]/90 border-b border-white/15 px-2.5 py-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
            {[
              { label: '📸 खराब / गलत सामान', q: 'मुझे खराब या गलत सामान मिला है (Damaged / Wrong item)' },
              { label: '🛍️ बेस्ट ऑफर', q: 'बेस्ट ऑफर और सस्ते प्रोडक्ट्स दिखाएं' },
              { label: '📦 ऑर्डर बुक करें', q: 'मुझे नया ऑर्डर बुक करना है' },
              { label: '🚚 ऑर्डर ट्रैक', q: 'मेरा ऑर्डर कहाँ है ट्रैक करें' },
              { label: '❌ ऑर्डर कैंसिल', q: 'मेरा ऑर्डर कैंसिल करना है' },
              { label: '💸 रिटर्न / रिफंड', q: 'मुझे रिटर्न और रिफंड चाहिए' },
              { label: '🔄 रिप्लेसमेंट बुक करें', q: 'मुझे प्रोडक्ट रिप्लेसमेंट बुक करना है' },
              { label: '📝 शिकायत दर्ज करें', q: 'मुझे शिकायत दर्ज करनी है' },
              { label: '💰 डिलीवरी व COD', q: 'डिलीवरी चार्ज और COD की जानकारी दें' },
            ].map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={() => appendAiReply(chip.q)}
                className="pointer-events-auto relative z-20 min-h-[38px] h-9 px-3 rounded-full bg-white border border-white/80 text-[#C2185B] text-xs font-bold whitespace-nowrap shrink-0 shadow-2xs cursor-pointer touch-manipulation"
              >
                {chip.label}
              </button>
            ))}
          </div>

          {/* Chat Feed */}
          <div
            ref={chatScrollRef}
            className={`flex-1 w-full max-w-2xl mx-auto overflow-y-auto overflow-x-hidden px-2.5 sm:px-4 py-3 ${
              pendingChatPhoto || showPhotoPickerMenu ? 'pb-48' : 'pb-28'
            } space-y-3 box-border`}
          >
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.sender === 'user' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-line ${
                    msg.sender === 'user'
                      ? 'bg-[#880E4F] text-white border border-white/25 rounded-br-sm font-medium shadow-sm'
                      : 'bg-white border border-white/30 text-slate-900 rounded-bl-sm shadow-sm'
                  }`}
                >
                  {msg.inspectionBadge && (
                    <div
                      className={`mb-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-extrabold border ${
                        msg.inspectionBadge.tone === 'emerald'
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : msg.inspectionBadge.tone === 'red'
                            ? 'bg-red-50 text-red-800 border-red-200'
                            : 'bg-amber-50 text-amber-900 border-amber-300'
                      }`}
                    >
                      {msg.inspectionBadge.tone === 'emerald' ? (
                        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>{msg.inspectionBadge.label}</span>
                    </div>
                  )}

                  {msg.photoUrl && (
                    <div className="mb-2 overflow-hidden rounded-xl border border-white/30 bg-black/10">
                      <img
                        src={msg.photoUrl}
                        alt="Uploaded item for inspection"
                        className="w-full max-w-[260px] max-h-60 object-contain mx-auto rounded-lg"
                        loading="lazy"
                        decoding="async"
                      />
                    </div>
                  )}

                  <div>
                    {msg.text ? (
                      <>
                        {msg.text.replace(/\*\*/g, '')}
                        {msg.isStreaming && (
                          <span
                            aria-hidden="true"
                            className="inline-block w-1.5 h-3.5 ml-1 align-middle bg-[#F43397] rounded-xs animate-pulse"
                          />
                        )}
                      </>
                    ) : msg.isStreaming ? (
                      <span
                        aria-label="Streaming response"
                        className="inline-flex items-center gap-1 py-1"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-[#F43397] animate-bounce [animation-delay:-0.2s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-[#F43397] animate-bounce [animation-delay:-0.1s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-[#F43397] animate-bounce" />
                      </span>
                    ) : null}
                  </div>

                  {/* Quick Upload Full-Item Photo Button inside AI message */}
                  {msg.promptPhotoRetry && msg.sender === 'ai' && (
                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => cameraInputRef.current?.click()}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#F43397] hover:bg-[#DB2777] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                      >
                        <Camera className="w-3.5 h-3.5 shrink-0" />
                        <span>Take Photo with Camera</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => galleryInputRef.current?.click()}
                        className="min-h-[38px] px-3 py-1.5 rounded-xl bg-pink-50 hover:bg-pink-100 border border-pink-200 text-[#C81E72] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer touch-manipulation"
                      >
                        <ImageIcon className="w-3.5 h-3.5 shrink-0" />
                        <span>Choose from Gallery</span>
                      </button>
                    </div>
                  )}

                  {/* Refund vs Replacement Choice Buttons after Damage Confirmation */}
                  {msg.resolutionChoice && (
                    <div className="mt-3 pt-2.5 border-t border-emerald-100 space-y-2">
                      <p className="text-[11px] font-extrabold text-slate-600">
                        अपना विकल्प चुनें (Choose your resolution):
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={Boolean(msg.resolutionChoice.resolved)}
                          onClick={() =>
                            handleChooseResolution(
                              msg.id,
                              msg.resolutionChoice!,
                              'refund'
                            )
                          }
                          className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer touch-manipulation ${
                            msg.resolutionChoice.resolved === 'refund'
                              ? 'bg-purple-600 text-white ring-2 ring-purple-300'
                              : msg.resolutionChoice.resolved
                                ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                : 'bg-purple-600 hover:bg-purple-700 active:scale-[0.98] text-white shadow-xs'
                          }`}
                        >
                          <RotateCcw className="w-4 h-4 shrink-0" />
                          <span>
                            {msg.resolutionChoice.resolved === 'refund'
                              ? 'I want a Refund ✓'
                              : 'I want a Refund'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(msg.resolutionChoice.resolved)}
                          onClick={() =>
                            handleChooseResolution(
                              msg.id,
                              msg.resolutionChoice!,
                              'replacement'
                            )
                          }
                          className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer touch-manipulation ${
                            msg.resolutionChoice.resolved === 'replacement'
                              ? 'bg-blue-600 text-white ring-2 ring-blue-300'
                              : msg.resolutionChoice.resolved
                                ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                                : 'bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white shadow-xs'
                          }`}
                        >
                          <RefreshCw className="w-4 h-4 shrink-0" />
                          <span>
                            {msg.resolutionChoice.resolved === 'replacement'
                              ? 'Replace with a New Piece ✓'
                              : 'Replace with a New Piece'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  <p
                    className={`text-[10px] mt-1 ${
                      msg.sender === 'user' ? 'text-pink-100 text-right' : 'text-slate-400'
                    }`}
                  >
                    {msg.timestamp}
                  </p>
                </div>

                {/* Live Firestore Recommended Product Cards inside Chat */}
                {msg.recommendedProducts && msg.recommendedProducts.length > 0 && (
                  <div className="mt-2 w-full grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {msg.recommendedProducts.map((p) => {
                      const thumb =
                        p.colors?.[0]?.photos?.[0]?.url ||
                        p.colors?.[0]?.image ||
                        p.image ||
                        p.images?.[0];
                      return (
                        <div
                          key={p.id}
                          className="p-2.5 rounded-xl bg-white border border-pink-200 flex items-center gap-2.5"
                        >
                          <div className="w-14 h-14 rounded-lg overflow-hidden bg-slate-50 border border-slate-200 shrink-0">
                            {thumb ? (
                              <img
                                src={thumb}
                                alt={p.title}
                                className="w-full h-full object-cover"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              <ProductVisual product={p} className="w-full h-full" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-900 line-clamp-1">
                              {p.title}
                            </p>
                            <p className="text-xs font-extrabold text-[#F43397] tabular-nums">
                              {formatINR(p.price)}{' '}
                              {p.discountPercent > 0 && (
                                <span className="text-[10px] text-emerald-600 ml-1">
                                  {p.discountPercent}% OFF
                                </span>
                              )}
                            </p>
                            <div className="flex items-center gap-1.5 mt-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setBookingProductId(p.id);
                                  setActiveForm('booking');
                                }}
                                className="min-h-[34px] h-8 px-2.5 rounded-lg bg-[#F43397] text-white text-[11px] font-extrabold cursor-pointer touch-manipulation"
                              >
                                ऑर्डर बुक करें
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setMode('closed');
                                  onOpenProduct(p);
                                }}
                                className="min-h-[34px] h-8 px-2.5 rounded-lg bg-slate-100 text-slate-800 text-[11px] font-bold cursor-pointer touch-manipulation"
                              >
                                देखें
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}

            {/* Interactive In-Chat Order Booking Card */}
            {activeForm === 'booking' && (
              <form
                onSubmit={handleConfirmInChatOrder}
                className="p-3.5 rounded-2xl bg-pink-50 border-2 border-[#F43397] space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <p className="font-display font-extrabold text-sm text-[#C81E72] inline-flex items-center gap-1.5">
                    <ShoppingBag className="w-4 h-4" />
                    <span>सीधे चैट में ऑर्डर बुक करें</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveForm(null)}
                    className="text-xs font-bold text-slate-500 px-2 min-h-[36px]"
                  >
                    बंद करें
                  </button>
                </div>

                <select
                  value={bookingProductId}
                  onChange={(e) => setBookingProductId(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-white border border-pink-200 text-xs sm:text-sm font-bold text-slate-900"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} — {formatINR(p.price)}
                    </option>
                  ))}
                </select>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={bookingName}
                    onChange={(e) => setBookingName(e.target.value)}
                    placeholder="आपका पूरा नाम *"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-pink-200 text-xs sm:text-sm"
                  />
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    maxLength={10}
                    value={bookingMobile}
                    onChange={(e) =>
                      setBookingMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                    }
                    placeholder="10-अंक मोबाइल नंबर *"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-pink-200 text-xs sm:text-sm tabular-nums"
                  />
                </div>

                <input
                  type="text"
                  required
                  value={bookingAddress}
                  onChange={(e) => setBookingAddress(e.target.value)}
                  placeholder="पूरा पता (मकान नं., मोहल्ला, शहर) *"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-pink-200 text-xs sm:text-sm"
                />

                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={bookingPincode}
                    onChange={(e) =>
                      setBookingPincode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="6-अंक पिनकोड *"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-pink-200 text-xs sm:text-sm tabular-nums"
                  />
                  <select
                    value={bookingPayment}
                    onChange={(e) =>
                      setBookingPayment(e.target.value as PaymentMethod)
                    }
                    className="w-full h-11 px-3 rounded-xl bg-white border border-pink-200 text-xs sm:text-sm font-bold"
                  >
                    <option value="COD">Cash on Delivery (COD)</option>
                    <option value="UPI">UPI Online</option>
                  </select>
                </div>

                <button
                  type="submit"
                  className="w-full min-h-[46px] h-11 rounded-xl bg-[#F43397] active:bg-[#DB2777] text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>कन्फर्म ऑर्डर बुक करें</span>
                </button>
              </form>
            )}

            {/* Interactive In-Chat Complaint Registration Card (#CMP...) */}
            {activeForm === 'complaint' && (
              <form
                onSubmit={handleConfirmComplaint}
                className="p-3.5 rounded-2xl bg-amber-50 border-2 border-amber-500 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <p className="font-display font-extrabold text-sm text-amber-900 inline-flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <span>शिकायत दर्ज करें (#CMP Ticket)</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveForm(null)}
                    className="text-xs font-bold text-slate-600 px-2 min-h-[36px]"
                  >
                    बंद करें
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={cmpName}
                    onChange={(e) => setCmpName(e.target.value)}
                    placeholder="आपका नाम *"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-amber-300 text-xs sm:text-sm"
                  />
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    maxLength={10}
                    value={cmpMobile}
                    onChange={(e) =>
                      setCmpMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                    }
                    placeholder="10-अंक मोबाइल नंबर *"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-amber-300 text-xs sm:text-sm tabular-nums"
                  />
                </div>

                <input
                  type="text"
                  value={cmpOrderId}
                  onChange={(e) => setCmpOrderId(e.target.value)}
                  placeholder="ऑर्डर नंबर (वैकल्पिक, जैसे #PMM1001)"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-amber-300 text-xs sm:text-sm"
                />

                <textarea
                  rows={2}
                  required
                  value={cmpIssue}
                  onChange={(e) => setCmpIssue(e.target.value)}
                  placeholder="अपनी समस्या विस्तार से लिखें... *"
                  className="w-full p-3 rounded-xl bg-white border border-amber-300 text-xs sm:text-sm"
                />

                <button
                  type="submit"
                  className="w-full min-h-[46px] h-11 rounded-xl bg-[#FB641B] active:bg-[#EA580C] text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>शिकायत दर्ज करें (#CMP)</span>
                </button>
              </form>
            )}

            {/* Interactive In-Chat Cancel Order Card */}
            {activeForm === 'cancel' && (
              <form
                onSubmit={handleConfirmInChatCancel}
                className="p-3.5 rounded-2xl bg-red-50 border-2 border-red-400 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <p className="font-display font-extrabold text-sm text-red-900 inline-flex items-center gap-1.5">
                    <XCircle className="w-4 h-4 text-red-600" />
                    <span>ऑर्डर कैंसिल करें</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveForm(null)}
                    className="text-xs font-bold text-slate-600 px-2 min-h-[36px]"
                  >
                    बंद करें
                  </button>
                </div>

                <input
                  type="text"
                  required
                  value={cancelOrderIdInput}
                  onChange={(e) => setCancelOrderIdInput(e.target.value)}
                  placeholder="Order ID लिखें (जैसे #PMM1001) *"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-red-300 text-xs sm:text-sm font-bold"
                />

                <select
                  value={cancelReasonInput}
                  onChange={(e) => setCancelReasonInput(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-white border border-red-300 text-xs sm:text-sm font-semibold"
                >
                  <option value="गलती से ऑर्डर हो गया (Ordered by mistake)">
                    गलती से ऑर्डर हो गया (Ordered by mistake)
                  </option>
                  <option value="गलत साइज़ या रंग चुन लिया (Wrong size/color)">
                    गलत साइज़ या रंग चुन लिया (Wrong size/color)
                  </option>
                  <option value="पता या मोबाइल नंबर बदलना है (Change address/mobile)">
                    पता या मोबाइल नंबर बदलना है (Change address/mobile)
                  </option>
                  <option value="दूसरा सामान खरीदना है (Want another item)">
                    दूसरा सामान खरीदना है (Want another item)
                  </option>
                  <option value="अभी नहीं चाहिए (Not needed now)">
                    अभी नहीं चाहिए (Not needed now)
                  </option>
                </select>

                <button
                  type="submit"
                  className="w-full min-h-[46px] h-11 rounded-xl bg-red-600 active:bg-red-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                >
                  <XCircle className="w-4 h-4" />
                  <span>ऑर्डर कैंसिल कन्फर्म करें</span>
                </button>
              </form>
            )}

            {/* Interactive In-Chat Return / Refund Request Card */}
            {activeForm === 'refund' && (
              <form
                onSubmit={handleConfirmInChatRefund}
                className="p-3.5 rounded-2xl bg-purple-50 border-2 border-purple-500 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <p className="font-display font-extrabold text-sm text-purple-900 inline-flex items-center gap-1.5">
                    <RotateCcw className="w-4 h-4 text-purple-600" />
                    <span>रिटर्न / रिफंड अनुरोध (Return &amp; Refund)</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveForm(null)}
                    className="text-xs font-bold text-slate-600 px-2 min-h-[36px]"
                  >
                    बंद करें
                  </button>
                </div>

                <input
                  type="text"
                  required
                  value={refundOrderId}
                  onChange={(e) => setRefundOrderId(e.target.value)}
                  placeholder="Order ID लिखें (जैसे #PMM1001) *"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-purple-300 text-xs sm:text-sm font-bold"
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={refundName}
                    onChange={(e) => setRefundName(e.target.value)}
                    placeholder="आपका नाम *"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-purple-300 text-xs sm:text-sm"
                  />
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    maxLength={10}
                    value={refundMobile}
                    onChange={(e) =>
                      setRefundMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                    }
                    placeholder="10-अंक मोबाइल नंबर *"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-purple-300 text-xs sm:text-sm tabular-nums"
                  />
                </div>

                <textarea
                  rows={2}
                  required
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                  placeholder="रिटर्न / रिफंड का कारण लिखें... *"
                  className="w-full p-3 rounded-xl bg-white border border-purple-300 text-xs sm:text-sm"
                />

                <div className="p-2.5 rounded-xl bg-white border border-purple-200 space-y-2">
                  <p className="text-[11px] font-extrabold text-purple-950">
                    💸 रिफंड कहाँ चाहिए? (रिटर्न मंज़ूर होने पर 0 से 3 दिन में रिफंड):
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRefundDestination('bank_upi')}
                      className={`p-2 rounded-lg border text-left text-[11px] font-bold cursor-pointer ${
                        refundDestination === 'bank_upi'
                          ? 'bg-emerald-50 border-emerald-600 text-emerald-950'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      🏦 सीधे बैंक / UPI खाते में रिफंड
                    </button>
                    <button
                      type="button"
                      onClick={() => setRefundDestination('wallet')}
                      className={`p-2 rounded-lg border text-left text-[11px] font-bold cursor-pointer ${
                        refundDestination === 'wallet'
                          ? 'bg-emerald-50 border-emerald-600 text-emerald-950'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      ⚡ ऐप वॉलेट में तुरंत रिफंड (Instant Wallet)
                    </button>
                  </div>
                  {refundDestination === 'bank_upi' && (
                    <input
                      type="text"
                      value={refundUpiOrBankDetails}
                      onChange={(e) => setRefundUpiOrBankDetails(e.target.value)}
                      placeholder="UPI ID या बैंक विवरण (वैकल्पिक — उदा. 9876543210@ybl)"
                      className="w-full h-9 px-2.5 rounded-lg bg-white border border-purple-200 text-xs"
                    />
                  )}
                </div>

                <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white border border-dashed border-purple-300 text-xs font-bold text-purple-800 cursor-pointer">
                  <span className="inline-flex items-center gap-1.5">
                    <Camera className="w-4 h-4 shrink-0" />
                    <span>
                      {refundPhoto
                        ? 'प्रोडक्ट फ़ोटो अटैच हो गई ✅ (बदलें)'
                        : 'प्रोडक्ट फ़ोटो अपलोड करें (वैकल्पिक)'}
                    </span>
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) compressCarePhoto(file, setRefundPhoto);
                    }}
                  />
                </label>
                {refundPhoto && (
                  <img
                    src={refundPhoto}
                    alt="Uploaded refund item"
                    className="w-20 h-20 rounded-xl object-cover border border-purple-300"
                    loading="lazy"
                    decoding="async"
                  />
                )}

                <button
                  type="submit"
                  disabled={isEvaluatingClaim}
                  className="w-full min-h-[46px] h-11 rounded-xl bg-purple-600 active:bg-purple-700 disabled:opacity-60 text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {isEvaluatingClaim
                      ? 'जाँच हो रही है... (Reviewing)'
                      : 'रिटर्न / रिफंड सबमिट करें'}
                  </span>
                </button>
              </form>
            )}

            {/* Interactive In-Chat Replacement Booking Card */}
            {activeForm === 'replacement' && (
              <form
                onSubmit={handleConfirmInChatReplacement}
                className="p-3.5 rounded-2xl bg-blue-50 border-2 border-blue-500 space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <p className="font-display font-extrabold text-sm text-blue-900 inline-flex items-center gap-1.5">
                    <RefreshCw className="w-4 h-4 text-blue-600" />
                    <span>रिप्लेसमेंट ऑर्डर बुक करें</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveForm(null)}
                    className="text-xs font-bold text-slate-600 px-2 min-h-[36px]"
                  >
                    बंद करें
                  </button>
                </div>

                <input
                  type="text"
                  required
                  value={repOrderId}
                  onChange={(e) => setRepOrderId(e.target.value)}
                  placeholder="Order ID लिखें (जैसे #PMM1001) *"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-blue-300 text-xs sm:text-sm font-bold"
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={repName}
                    onChange={(e) => setRepName(e.target.value)}
                    placeholder="आपका नाम *"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-blue-300 text-xs sm:text-sm"
                  />
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    maxLength={10}
                    value={repMobile}
                    onChange={(e) =>
                      setRepMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                    }
                    placeholder="10-अंक मोबाइल नंबर *"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-blue-300 text-xs sm:text-sm tabular-nums"
                  />
                </div>

                <input
                  type="text"
                  value={repSize}
                  onChange={(e) => setRepSize(e.target.value)}
                  placeholder="नया साइज़ या रंग (जैसे XL / Black — वैकल्पिक)"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-blue-300 text-xs sm:text-sm"
                />

                <textarea
                  rows={2}
                  required
                  value={repReason}
                  onChange={(e) => setRepReason(e.target.value)}
                  placeholder="रिप्लेसमेंट का कारण लिखें... *"
                  className="w-full p-3 rounded-xl bg-white border border-blue-300 text-xs sm:text-sm"
                />

                <label className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white border border-dashed border-blue-300 text-xs font-bold text-blue-800 cursor-pointer">
                  <span className="inline-flex items-center gap-1.5">
                    <Camera className="w-4 h-4 shrink-0" />
                    <span>
                      {repPhoto
                        ? 'प्रोडक्ट फ़ोटो अटैच हो गई ✅ (बदलें)'
                        : 'प्रोडक्ट फ़ोटो अपलोड करें (वैकल्पिक)'}
                    </span>
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) compressCarePhoto(file, setRepPhoto);
                    }}
                  />
                </label>
                {repPhoto && (
                  <img
                    src={repPhoto}
                    alt="Uploaded replacement item"
                    className="w-20 h-20 rounded-xl object-cover border border-blue-300"
                    loading="lazy"
                    decoding="async"
                  />
                )}

                <button
                  type="submit"
                  disabled={isEvaluatingClaim}
                  className="w-full min-h-[46px] h-11 rounded-xl bg-blue-600 active:bg-blue-700 disabled:opacity-60 text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>
                    {isEvaluatingClaim
                      ? 'जाँच हो रही है... (Reviewing)'
                      : 'रिप्लेसमेंट बुक कन्फर्म करें'}
                  </span>
                </button>
              </form>
            )}
          </div>

          {/* Hidden Native File Inputs: Camera (environment) & Gallery */}
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handleChatPhotoFileSelected}
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleChatPhotoFileSelected}
          />

          {/* Fixed Bottom Chat Composer with Camera / Gallery Options & Photo Preview */}
          <form
            onSubmit={handleChatSubmit}
            className="fixed bottom-0 inset-x-0 z-40 w-full bg-[#C2185B] border-t border-white/20 px-2.5 sm:px-4 py-2 box-border shadow-[0_-4px_20px_rgba(15,23,42,0.18)]"
          >
            <div className="w-full max-w-2xl mx-auto space-y-2">
              {/* Two-Option Camera / Gallery Chooser Sheet */}
              {showPhotoPickerMenu && (
                <div className="p-2.5 rounded-2xl bg-white border border-white/30 shadow-md">
                  <div className="flex items-center justify-between mb-2 px-1">
                    <span className="text-xs font-extrabold text-[#9D174D]">
                      पूरे प्रोडक्ट की साफ फ़ोटो भेजें (Upload Full-Item Photo)
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowPhotoPickerMenu(false)}
                      aria-label="Close photo options"
                      className="w-7 h-7 rounded-full bg-pink-50 text-slate-600 inline-flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="min-h-[48px] px-3 py-2.5 rounded-xl bg-[#D81B60] hover:bg-[#C2185B] text-white font-extrabold text-xs inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
                    >
                      <Camera className="w-4 h-4 shrink-0" />
                      <span>Take Photo with Camera</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="min-h-[48px] px-3 py-2.5 rounded-xl bg-pink-50 hover:bg-pink-100 border border-pink-200 text-[#9D174D] font-extrabold text-xs inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
                    >
                      <ImageIcon className="w-4 h-4 shrink-0" />
                      <span>Choose from Gallery</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Selected / Captured Photo Preview Above Input */}
              {pendingChatPhoto && (
                <div className="p-2 rounded-2xl bg-white border border-white/30 flex items-center gap-2.5 shadow-sm">
                  <div className="relative shrink-0">
                    <img
                      src={pendingChatPhoto}
                      alt="Selected preview"
                      className="w-16 h-16 rounded-xl object-cover border border-pink-300 bg-white"
                      loading="lazy"
                      decoding="async"
                    />
                    <button
                      type="button"
                      onClick={() => setPendingChatPhoto(null)}
                      aria-label="Remove photo"
                      className="absolute -top-1.5 -right-1.5 w-6 h-6 rounded-full bg-red-600 text-white inline-flex items-center justify-center shadow cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs font-extrabold text-slate-900 truncate">
                      📷 फ़ोटो तैयार है — Send दबाएं (Ready to inspect)
                    </p>
                    {customerOrders.length > 0 && (
                      <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                        <span className="text-[10px] font-bold text-slate-500 shrink-0">
                          Order:
                        </span>
                        {customerOrders.slice(0, 4).map((ord) => {
                          const active =
                            (selectedClaimOrderId || customerOrders[0]?.orderId) ===
                            ord.orderId;
                          return (
                            <button
                              key={ord.orderId}
                              type="button"
                              onClick={() => setSelectedClaimOrderId(ord.orderId)}
                              className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold whitespace-nowrap cursor-pointer ${
                                active
                                  ? 'bg-[#D81B60] text-white'
                                  : 'bg-slate-100 border border-slate-200 text-slate-700'
                              }`}
                            >
                              {ord.orderId}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowPhotoPickerMenu((prev) => !prev)}
                  disabled={isInspectingPhoto}
                  aria-label="Attach photo from camera or gallery"
                  title="Camera / Gallery Photo"
                  className={`pointer-events-auto relative z-30 min-w-[44px] min-h-[44px] h-11 px-3 rounded-xl border font-bold inline-flex items-center justify-center shrink-0 cursor-pointer touch-manipulation transition-colors ${
                    showPhotoPickerMenu || pendingChatPhoto
                      ? 'bg-[#880E4F] border-white/50 text-white'
                      : 'bg-white hover:bg-pink-50 border-white/80 text-[#D81B60]'
                  }`}
                >
                  <Camera className="w-5 h-5" />
                </button>
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder={
                    pendingChatPhoto
                      ? 'समस्या लिखें (वैकल्पिक) या Send दबाएं...'
                      : 'हिंदी, Hinglish या English में कुछ भी पूछें...'
                  }
                  className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-white border border-white/80 text-sm text-slate-900 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-white/60"
                />
                <button
                  type="submit"
                  disabled={
                    isInspectingPhoto ||
                    isChatThinking ||
                    (!chatInput.trim() && !pendingChatPhoto)
                  }
                  aria-label="Send message"
                  className="pointer-events-auto relative z-30 min-w-[48px] min-h-[44px] h-11 px-4 rounded-xl bg-white active:bg-pink-50 disabled:opacity-50 text-[#D81B60] font-extrabold inline-flex items-center justify-center shrink-0 shadow-xs cursor-pointer touch-manipulation"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* DIRECT WHATSAPP & PHONE CALL CUSTOMER CARE SCREEN */}
      {mode === 'voice' && (
        <div
          role="region"
          aria-label={`${shopName} — Direct Customer Care`}
          className="fixed inset-0 z-[80] w-full max-w-full h-[100dvh] bg-gradient-to-b from-[#AD1457] via-[#C2185B] to-[#880E4F] text-white flex flex-col box-border overflow-hidden"
        >
          {/* Sticky Top Header with Clear Back (← वापस जाएं) & Close (✕) */}
          <div className="sticky top-0 z-40 w-full bg-[#AD1457]/95 backdrop-blur-sm border-b border-white/20 px-2.5 sm:px-5 py-2.5 flex items-center justify-between gap-2 box-border shrink-0">
            <button
              type="button"
              onClick={handleExitToHome}
              aria-label="होम स्क्रीन पर वापस जाएं"
              className="pointer-events-auto relative z-40 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 hover:bg-white/25 active:bg-white/30 border border-white/25 text-white font-bold text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
            >
              <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
              <span>वापस जाएं</span>
            </button>

            <div className="min-w-0 flex-1 text-center">
              <p className="font-display font-extrabold text-xs sm:text-sm text-white truncate">
                {shopName} — Customer Care
              </p>
              <p className="text-[11px] text-emerald-200 font-semibold inline-flex items-center justify-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-300 inline-block" />
                <span>Direct WhatsApp &amp; Phone Support</span>
              </p>
            </div>

            <button
              type="button"
              onClick={handleExitToHome}
              aria-label="बंद करें और होम पर जाएं"
              title="Close & Return to Home"
              className="pointer-events-auto relative z-40 min-w-[44px] min-h-[44px] w-11 h-11 rounded-xl bg-white/15 hover:bg-white/25 active:bg-white/30 border border-white/25 text-white inline-flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Center Direct Support Card */}
          <div className="flex-1 overflow-y-auto overflow-x-hidden px-4 py-6 flex flex-col items-center justify-center gap-5 w-full max-w-md mx-auto">
            <div className="w-20 h-20 rounded-full bg-white text-[#D81B60] flex items-center justify-center shadow-lg border-4 border-white/30">
              <Headphones className="w-10 h-10" />
            </div>

            <div className="text-center space-y-1.5">
              <h2 className="font-display font-extrabold text-xl sm:text-2xl leading-tight">
                {shopName} हेल्प डेस्क
              </h2>
              <p className="text-xs sm:text-sm text-pink-100 leading-relaxed">
                ऑर्डर, साइज़, डिलीवरी या एक्सचेंज के लिए सीधे हमारे कासगंज स्टोर
                से व्हाट्सऐप या फोन कॉल पर बात करें।
              </p>
            </div>

            <div className="w-full rounded-2xl bg-white text-slate-900 p-4 sm:p-5 shadow-xl space-y-3.5">
              <div className="space-y-1.5 pb-3 border-b border-slate-200 text-xs">
                <p className="font-extrabold text-sm text-[#AD1457]">
                  {shopName}
                </p>
                <p className="text-slate-700 flex items-start gap-2">
                  <MapPin className="w-4 h-4 text-[#D81B60] shrink-0 mt-0.5" />
                  <span>{shopAddress}</span>
                </p>
                <p className="text-slate-700 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#D81B60] shrink-0" />
                  <span>Support Hours: {supportHours}</span>
                </p>
                <p className="text-slate-700 flex items-center gap-2 font-bold">
                  <PhoneCall className="w-4 h-4 text-[#D81B60] shrink-0" />
                  <span>{supportPhone}</span>
                </p>
              </div>

              <a
                href={supportWhatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[52px] h-13 px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] active:bg-[#166534] text-white font-extrabold text-sm sm:text-base inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer touch-manipulation"
              >
                <MessageCircle className="w-5 h-5 shrink-0" />
                <span>Chat on WhatsApp</span>
              </a>

              <a
                href={supportTelHref}
                className="w-full min-h-[52px] h-13 px-4 rounded-xl bg-[#D81B60] hover:bg-[#C2185B] active:bg-[#AD1457] text-white font-extrabold text-sm sm:text-base inline-flex items-center justify-center gap-2.5 shadow-sm transition-colors cursor-pointer touch-manipulation"
              >
                <PhoneCall className="w-5 h-5 shrink-0" />
                <span>Call Customer Care</span>
              </a>

              <button
                type="button"
                onClick={() => setMode('chat')}
                className="w-full min-h-[46px] h-11 px-4 rounded-xl bg-pink-50 hover:bg-pink-100 border border-pink-200 text-[#AD1457] font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
              >
                <Camera className="w-4 h-4 shrink-0" />
                <span>ZivkoShop सपोर्ट चैट व फ़ोटो जाँच खोलें</span>
              </button>
            </div>
          </div>

          {/* Bottom Back / Close Bar */}
          <div className="shrink-0 w-full bg-[#880E4F]/95 border-t border-white/15 px-4 py-4">
            <div className="w-full max-w-sm mx-auto">
              <button
                type="button"
                onClick={closeDirectSupport}
                className="pointer-events-auto relative z-30 w-full min-h-[48px] h-12 rounded-2xl bg-white/15 hover:bg-white/25 active:bg-white/30 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 border border-white/25 cursor-pointer touch-manipulation"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>वापस जाएं (Close)</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
