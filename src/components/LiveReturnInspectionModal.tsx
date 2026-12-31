import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Flashlight,
  FlashlightOff,
  Loader2,
  MessageCircle,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Tag,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  LiveInspectionChatMessage,
  LiveInspectionConditionStatus,
  LiveReturnInspectionReport,
  ReturnRequestType,
  StoreOrder,
} from '../types';
import { useHindiVoiceGuide } from '../utils/hindiVoiceGuide';

interface LiveReturnInspectionModalProps {
  order: StoreOrder;
  orderedProductImage?: string;
  productCategory?: string;
  productBrand?: string;
  orderedPrice?: number;
  sizeOptions?: string[];
  colorOptions?: string[];
  requestType: ReturnRequestType;
  reason: string;
  preferredSize?: string;
  preferredColor?: string;
  customerNote?: string;
  triggeredBy?: 'customer' | 'admin_invite' | 'seller_invite';
  onClose: () => void;
  onChangeReason?: () => void;
  onMismatchAlert?: (info: {
    orderId: string;
    reason: string;
    observedHindi: string;
    livePhoto: string;
  }) => void;
  onCompleteInspection: (report: LiveReturnInspectionReport) => void;
}

type InspectionStep = 1 | 2 | 3 | 4;
type ReasonMode = 'size_change' | 'wrong_item' | 'damage_defect';

interface GeminiInspectApiResult {
  detectedCategoryHindi?: string;
  productMatchStatus: 'matched' | 'mismatched';
  verdictHeadlineHindi?: string;
  orderedSummaryHindi?: string;
  visibleItemObservedHindi?: string;
  reasonAlignmentHindi?: string;
  hasDefectOrDamage: boolean;
  defectDetailsHindi: string;
  aiVerdictOption:
    | 'Return Approve'
    | 'Size-Color Exchange'
    | 'Exchange Only'
    | 'Reject';
  conditionStatus: LiveInspectionConditionStatus;
  conditionLabelHindi: string;
  aiRecommendation: 'approve' | 'reject' | 'manual_review';
  confidenceScore: number;
  tagAndPackagingVisible: boolean;
  damageObservedHindi: string;
  adminSummaryHindi: string;
  aiGreetingHindi: string;
  needsClarification: boolean;
}

interface DynamicStepConfig {
  pillLabel: string;
  badge: string;
  titleHindi: string;
  promptHindi: string;
  speechHindi: string;
  captureButtonLabel: string;
  retakeButtonLabel: string;
  nextButtonLabel: string;
}

function classifyReasonMode(
  reason: string,
  requestType: ReturnRequestType
): ReasonMode {
  if (/गलत|दूसरा|wrong|different item/i.test(reason)) return 'wrong_item';
  if (/साइज़|size|छोटा|बड़ा|fit|color|रंग|पसंद नहीं|didn't like|उम्मीद|डिज़ाइन|लुक|महंगा|ज़रूरत|फ़िटिंग/i.test(reason)) {
    return 'size_change';
  }
  if (
    requestType === 'exchange' &&
    !/कटा|फटा|खराब|टूटा|torn|damaged|defect|broken|stain|दाग/i.test(reason)
  ) {
    return 'size_change';
  }
  return 'damage_defect';
}

function nowTimeLabel(): string {
  return new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function captureVideoFrameCompressed(
  videoEl: HTMLVideoElement,
  maxSide: number = 640,
  quality: number = 0.6
): string | null {
  if (!videoEl || videoEl.videoWidth < 20 || videoEl.videoHeight < 20) {
    return null;
  }
  const vw = videoEl.videoWidth;
  const vh = videoEl.videoHeight;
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
  if (!ctx) return null;
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(videoEl, 0, 0, outW, outH);
  return canvas.toDataURL('image/jpeg', quality);
}

/**
 * Compresses a data URL or CORS-accessible image URL strictly to maxWidth 400px
 * and JPEG quality 0.5 (under ~40KB) for ultra-fast 2–4s quality verification.
 */
async function compressImageForAiPayload(
  src: string,
  maxWidth: number = 400,
  initialQuality: number = 0.5
): Promise<string> {
  let clean = (src || '').trim();
  if (!clean) return '';

  if (/images\.unsplash\.com/i.test(clean)) {
    try {
      const parsed = new URL(clean);
      parsed.searchParams.set('w', '400');
      parsed.searchParams.set('q', '50');
      parsed.searchParams.set('fm', 'jpg');
      clean = parsed.toString();
    } catch {
      // keep original URL
    }
  }

  return new Promise<string>((resolve) => {
    const timer = window.setTimeout(() => resolve(clean), 1800);
    const img = new Image();
    if (!clean.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const naturalW = img.naturalWidth || img.width;
        const naturalH = img.naturalHeight || img.height;
        if (!naturalW || !naturalH) {
          resolve(clean);
          return;
        }
        const encodeScaled = (targetMaxW: number, q: number): string => {
          let outW = naturalW;
          let outH = naturalH;
          if (outW > targetMaxW) {
            outH = Math.max(1, Math.round((naturalH * targetMaxW) / outW));
            outW = targetMaxW;
          }
          const canvas = document.createElement('canvas');
          canvas.width = outW;
          canvas.height = outH;
          const ctx = canvas.getContext('2d');
          if (!ctx) return clean;
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, outW, outH);
          ctx.drawImage(img, 0, 0, outW, outH);
          return canvas.toDataURL('image/jpeg', q);
        };

        let compressed = encodeScaled(maxWidth, initialQuality);
        // Keep base64 payload comfortably under 40KB raw binary (~54,000 chars)
        if (compressed.length > 54000) {
          compressed = encodeScaled(Math.min(maxWidth, 360), 0.42);
        }
        if (compressed.length > 54000) {
          compressed = encodeScaled(320, 0.36);
        }
        resolve(compressed);
      } catch {
        // Cross-origin tainted canvas: pass original URL so server fetches it cleanly
        resolve(clean);
      }
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(clean);
    };
    img.src = clean;
  });
}

export const LiveReturnInspectionModal: React.FC<
  LiveReturnInspectionModalProps
> = ({
  order,
  orderedProductImage = '',
  productCategory = '',
  productBrand = '',
  orderedPrice,
  sizeOptions = ['S', 'M', 'L', 'XL', 'XXL'],
  colorOptions = ['Black', 'White', 'Blue', 'Red', 'Pink', 'Green'],
  requestType,
  reason,
  preferredSize,
  preferredColor,
  triggeredBy = 'customer',
  onClose,
  onChangeReason,
  onMismatchAlert,
  onCompleteInspection,
}) => {
  const { voiceEnabled, toggleVoice, speakField, stopVoice } =
    useHindiVoiceGuide();

  const [step, setStep] = useState<InspectionStep>(1);
  const [selectedNewSize, setSelectedNewSize] = useState<string>(
    preferredSize || ''
  );
  const [selectedNewColor, setSelectedNewColor] = useState<string>(
    preferredColor || ''
  );

  // Live captures
  const [step1Photo, setStep1Photo] = useState('');
  const [step2Photo, setStep2Photo] = useState('');
  const [step3Photo, setStep3Photo] = useState('');
  const [liveVideoUrl, setLiveVideoUrl] = useState('');
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [videoKeyFrames, setVideoKeyFrames] = useState<string[]>([]);
  const [burstCapturing, setBurstCapturing] = useState(false);

  // Camera + Torch state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoTrackRef = useRef<MediaStreamTrack | null>(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState<boolean | null>(null);
  const [cameraNotice, setCameraNotice] = useState('');

  // Live Video Recorder refs/state
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const frameSampleTimerRef = useRef<number | null>(null);
  const sampledFramesRef = useRef<string[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);

  // Step 4: Gemini Vision + Conversational AI Inspector state
  const [inspecting, setInspecting] = useState(false);
  const [inspectStage, setInspectStage] = useState<
    'compressing' | 'comparing' | 'verdict'
  >('compressing');
  const [inspectError, setInspectError] = useState('');
  const [aiResult, setAiResult] = useState<GeminiInspectApiResult | null>(null);
  const [chatLog, setChatLog] = useState<LiveInspectionChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [chatBusy, setChatBusy] = useState(false);
  const [updatedAdminNote, setUpdatedAdminNote] = useState('');
  const mismatchNotifiedRef = useRef<boolean>(false);
  const inspectionInFlightRef = useRef<boolean>(false);
  const stepLockedTo4Ref = useRef<boolean>(false);
  const onMismatchAlertRef = useRef(onMismatchAlert);
  const speakFieldRef = useRef(speakField);
  const stopVoiceRef = useRef(stopVoice);
  useEffect(() => {
    onMismatchAlertRef.current = onMismatchAlert;
  }, [onMismatchAlert]);
  useEffect(() => {
    speakFieldRef.current = speakField;
  }, [speakField]);
  useEffect(() => {
    stopVoiceRef.current = stopVoice;
  }, [stopVoice]);

  const primaryItem = order.items[0];
  const resolvedRefImage = orderedProductImage || primaryItem?.image || '';
  const itemTitle = primaryItem?.title || 'Ordered Item';
  const resolvedBrand = productBrand || primaryItem?.brand || '';
  const orderedSize = primaryItem?.selectedSize || '';
  const orderedColor = primaryItem?.selectedColor || '';
  const resolvedPrice =
    orderedPrice && orderedPrice > 0
      ? orderedPrice
      : Number(primaryItem?.unitPrice) ||
        Math.round(
          (Number(primaryItem?.lineTotal) || Number(order.grandTotal) || 0) /
            Math.max(1, primaryItem?.quantity || 1)
        );

  const reasonMode = useMemo(
    () => classifyReasonMode(reason, requestType),
    [reason, requestType]
  );

  const orderContextShort = useMemo(() => {
    const parts = [
      resolvedBrand ? resolvedBrand : '',
      orderedSize ? `साइज़ ${orderedSize}` : '',
      orderedColor ? `रंग ${orderedColor}` : '',
    ].filter(Boolean);
    return parts.join(', ');
  }, [resolvedBrand, orderedSize, orderedColor]);

  const stepConfigs = useMemo<Record<1 | 2 | 3, DynamicStepConfig>>(() => {
    const spokenName = `${resolvedBrand ? `${resolvedBrand} ` : ''}${itemTitle}`;
    if (reasonMode === 'size_change') {
      return {
        1: {
          pillLabel: '1. सामान व टैग',
          badge: 'STEP 1 / 4 · पूरा सामान व ब्रांड/साइज़ टैग',
          titleHindi: 'पूरा सामान + ब्रांड/साइज़ टैग दिखाएं',
          promptHindi: `कृपया "${itemTitle}" को पूरा सामने रखें ताकि इसका ब्रांड व साइज़ टैग (${orderedSize || 'Size Label'}) साफ़ दिखे।`,
          speechHindi: `चरण एक। साइज़ बदलने के लिए कृपया ${spokenName} को कैमरे के सामने रखें ताकि पूरा सामान और साइज़ टैग साफ़ दिखाई दे।`,
          captureButtonLabel: '📸 पूरा सामान + टैग फ़ोटो लें',
          retakeButtonLabel: '🔄 Step 1 फ़ोटो दोबारा लें',
          nextButtonLabel: 'Step 2 (लाइव तुलना) पर जाएं',
        },
        2: {
          pillLabel: '2. लाइव तुलना',
          badge: 'STEP 2 / 4 · ऑर्डर से लाइव फ़ोटो / वीडियो तुलना',
          titleHindi: 'ऑर्डर किए सामान से लाइव तुलना दिखाएं',
          promptHindi: `अब "${itemTitle}" का रंग, डिज़ाइन व साफ़ हालत दिखाते हुए 1 लाइव फ़ोटो लें और 3–10 सेकंड घुमाकर वीडियो या 3-एंगल स्कैन लें।`,
          speechHindi: `चरण दो। अब ऑर्डर से मिलान के लिए ${spokenName} का रंग और साफ़ हालत कैमरे में दिखाते हुए फ़ोटो लें और छोटा लाइव वीडियो रिकॉर्ड करें।`,
          captureButtonLabel: '📸 2A. लाइव तुलना फ़ोटो लें',
          retakeButtonLabel: '🔄 तुलना फ़ोटो दोबारा लें',
          nextButtonLabel: 'Step 3 (पैकिंग व टैग चेक) पर जाएं',
        },
        3: {
          pillLabel: '3. पैकिंग / टैग',
          badge: 'STEP 3 / 4 · असली पैकिंग व टैग सुरक्षित जाँच',
          titleHindi: 'असली टैग, लेबल व पैकिंग दिखाएं',
          promptHindi: `अंतिम जाँच: कृपया "${itemTitle}" का असली ब्रांड टैग, बारकोड लेबल और पैकिंग बॉक्स/पॉलीबैग सुरक्षित दिखाकर फ़ोटो लें।`,
          speechHindi: `चरण तीन। अब ${spokenName} का असली ब्रांड टैग और पैकिंग बॉक्स कैमरे के सामने दिखाएं ताकि एक्सचेंज तुरंत मंज़ूर हो सके।`,
          captureButtonLabel: '📸 पैकिंग व टैग फ़ोटो लें',
          retakeButtonLabel: '🔄 पैकिंग/टैग फ़ोटो दोबारा लें',
          nextButtonLabel: '✅ Step 4: टीम जाँच रिपोर्ट देखें',
        },
      };
    }

    if (reasonMode === 'wrong_item') {
      return {
        1: {
          pillLabel: '1. मिला सामान',
          badge: 'STEP 1 / 4 · जो सामान मिला उसे पूरा दिखाएं',
          titleHindi: 'मिला हुआ पूरा सामान दिखाएं',
          promptHindi: `आपने "${itemTitle}" ऑर्डर किया था। कृपया डिलीवरी में मिले पूरे सामान को कैमरे के सामने रखकर फ़ोटो लें।`,
          speechHindi: `चरण एक। आपने ${spokenName} ऑर्डर किया था। कृपया जो सामान आपको मिला है उसकी पूरी लाइव फ़ोटो लें।`,
          captureButtonLabel: '📸 मिले सामान की फ़ोटो लें',
          retakeButtonLabel: '🔄 Step 1 फ़ोटो दोबारा लें',
          nextButtonLabel: 'Step 2 (लेबल व तुलना) पर जाएं',
        },
        2: {
          pillLabel: '2. लेबल/बॉक्स',
          badge: 'STEP 2 / 4 · ब्रांड लेबल / रंग / वेरिएंट दिखाएं',
          titleHindi: 'गलत नाम, लेबल, रंग या मॉडल पास से दिखाएं',
          promptHindi: `मिली हुई वस्तु का ब्रांड नाम, बॉक्स स्टीकर, रंग या अलग मॉडल पास से फ़ोटो लें और छोटा लाइव वीडियो रिकॉर्ड करें।`,
          speechHindi: `चरण दो। मिले हुए सामान पर लिखा नाम, साइज़, रंग या स्टीकर पास से दिखाएं और छोटा लाइव वीडियो लें।`,
          captureButtonLabel: '📸 2A. लेबल / अंतर फ़ोटो लें',
          retakeButtonLabel: '🔄 लेबल फ़ोटो दोबारा लें',
          nextButtonLabel: 'Step 3 (बॉक्स / टैग) पर जाएं',
        },
        3: {
          pillLabel: '3. पैकिंग / बिल',
          badge: 'STEP 3 / 4 · पैकिंग बॉक्स व इनवॉइस स्टीकर',
          titleHindi: 'असली पैकिंग, टैग या शिपिंग लेबल दिखाएं',
          promptHindi:
            'कृपया सामान के साथ आया असली टैग, बॉक्स या ऊपर चिपका ऑर्डर स्टीकर कैमरे में दिखाकर फ़ोटो लें।',
          speechHindi:
            'चरण तीन। कृपया सामान का बॉक्स, टैग या पैकेट के ऊपर लगा स्टीकर कैमरे के सामने दिखाकर फ़ोटो लें।',
          captureButtonLabel: '📸 टैग / पैकिंग फ़ोटो लें',
          retakeButtonLabel: '🔄 टैग/पैकिंग फ़ोटो दोबारा लें',
          nextButtonLabel: '✅ Step 4: टीम जाँच रिपोर्ट देखें',
        },
      };
    }

    return {
      1: {
        pillLabel: '1. पूरा सामान',
        badge: 'STEP 1 / 4 · पूरा सामान (Full Item)',
        titleHindi: 'पूरा सामान दिखाएं (Full Item Photo)',
        promptHindi: `कृपया "${itemTitle}" को पूरा कैमरे के सामने रखकर साफ़ लाइव फ़ोटो लें ताकि ऑर्डर से मिलान हो सके।`,
        speechHindi: `चरण एक। कृपया ${spokenName} को कैमरे के सामने रखकर एक साफ़ लाइव फ़ोटो लें।`,
        captureButtonLabel: '📸 पूरा सामान लाइव फ़ोटो लें',
        retakeButtonLabel: '🔄 Step 1 फ़ोटो दोबारा लें',
        nextButtonLabel: 'Step 2 (खराबी + वीडियो) पर जाएं',
      },
      2: {
        pillLabel: '2. खराबी+वीडियो',
        badge: 'STEP 2 / 4 · पास से खराबी फ़ोटो + लाइव वीडियो',
        titleHindi: 'जहाँ टूट-फूट, दरार या खराबी है वह हिस्सा दिखाएं',
        promptHindi: `जहाँ दरार, टूटा हिस्सा, खरोंच, दाग, कटा-फटा या कोई खराबी है, पास से फ़ोटो लें और सामान घुमाकर लाइव वीडियो/स्कैन रिकॉर्ड करें।`,
        speechHindi: `चरण दो। अब ${spokenName} में जहाँ टूट-फूट, दरार, कटा-फटा या खराबी है, पास से लाइव फ़ोटो लें और छोटा लाइव वीडियो रिकॉर्ड करें।`,
        captureButtonLabel: '📸 2A. खराबी की पास से फ़ोटो लें',
        retakeButtonLabel: '🔄 खराबी की फ़ोटो दोबारा लें',
        nextButtonLabel: 'Step 3 (टैग / पैकिंग) पर जाएं',
      },
      3: {
        pillLabel: '3. टैग / पैकिंग',
        badge: 'STEP 3 / 4 · असली टैग, बॉक्स या ब्रांड लेबल',
        titleHindi: 'असली टैग, पैकिंग या बॉक्स दिखाएं',
        promptHindi: `अंतिम चरण: कृपया "${itemTitle}" का असली टैग, ब्रांड लेबल या पैकिंग बॉक्स कैमरे के सामने दिखाएं।`,
        speechHindi: `चरण तीन। अब कृपया ${spokenName} का असली टैग, ब्रांड लेबल या पैकिंग बॉक्स कैमरे के सामने दिखाकर फ़ोटो लें।`,
        captureButtonLabel: '📸 टैग / पैकिंग फ़ोटो लें',
        retakeButtonLabel: '🔄 टैग/पैकिंग फ़ोटो दोबारा लें',
        nextButtonLabel: '✅ Step 4: टीम जाँच रिपोर्ट देखें',
      },
    };
  }, [reasonMode, itemTitle, resolvedBrand, orderedSize]);

  const quickChatReplies = useMemo(() => {
    if (reasonMode === 'size_change') {
      return [
        'सामान बिल्कुल नया व बिना इस्तेमाल किए है, बस साइज़ बदलना है।',
        'जी, असली टैग, लेबल और पैकिंग पूरी तरह सुरक्षित हैं।',
        'कृपया नया सही साइज़ भेजकर एक्सचेंज मंज़ूर करें।',
      ];
    }
    if (reasonMode === 'wrong_item') {
      return [
        'जो सामान मिला वह मेरे ऑर्डर किए गए पीस से अलग है।',
        'असली बॉक्स व शिपिंग लेबल के साथ फ़ोटो ले ली है।',
        'कृपया सही ऑर्डर वाला सामान भेजें या वापसी मंज़ूर करें।',
      ];
    }
    return [
      'हाँ, पैकेट खोलते ही यह टूट-फूट / खराबी दिखी है।',
      'जी, सामान का असली टैग, बॉक्स और पुर्जे बिल्कुल सुरक्षित हैं।',
      'कृपया नया सही पीस भेजें या रिटर्न/एक्सचेंज मंज़ूर करें।',
    ];
  }, [reasonMode]);

  const productDetailsSummary = useMemo(
    () =>
      order.items
        .map(
          (it) =>
            `${it.quantity}x ${it.title}${it.brand || resolvedBrand ? ` (${it.brand || resolvedBrand})` : ''}${it.selectedSize ? ` · Size: ${it.selectedSize}` : ''}${it.selectedColor ? ` · Color: ${it.selectedColor}` : ''}`
        )
        .join(', '),
    [order.items, resolvedBrand]
  );

  const handleFallbackPhotoFile = (
    targetStep: 1 | 2 | 3,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || '');
      if (!raw.startsWith('data:image/')) return;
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
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, outW, outH);
        const compressed = canvas.toDataURL('image/jpeg', 0.6);
        if (targetStep === 1) setStep1Photo(compressed);
        else if (targetStep === 2) setStep2Photo(compressed);
        else setStep3Photo(compressed);
      };
      img.src = raw;
    };
    reader.readAsDataURL(file);
  };

  const handleFallbackLiveVideoFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !file.type.startsWith('video/')) return;

    try {
      const objectUrl = URL.createObjectURL(file);
      const videoEl = document.createElement('video');
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.preload = 'auto';
      videoEl.src = objectUrl;

      await new Promise<void>((resolve, reject) => {
        videoEl.onloadeddata = () => resolve();
        videoEl.onerror = () => reject(new Error('Video load error'));
      });

      const dur =
        videoEl.duration && Number.isFinite(videoEl.duration)
          ? Math.max(1, Math.round(videoEl.duration))
          : 5;
      setVideoDurationSec(dur);

      const sampleTimes = [0.2, dur * 0.45, Math.max(0.4, dur * 0.8)];
      const frames: string[] = [];
      for (const t of sampleTimes) {
        const clamped = Math.min(Math.max(0.05, t), Math.max(0.1, dur - 0.1));
        await new Promise<void>((resSeek) => {
          videoEl.onseeked = () => {
            const shot = captureVideoFrameCompressed(videoEl, 640, 0.6);
            if (shot) frames.push(shot);
            resSeek();
          };
          videoEl.currentTime = clamped;
        });
      }
      URL.revokeObjectURL(objectUrl);

      if (frames.length > 0) {
        setVideoKeyFrames(frames);
        if (!step2Photo) setStep2Photo(frames[0]);
      }

      const reader = new FileReader();
      reader.onload = () => {
        const vData = String(reader.result || '');
        if (vData.startsWith('data:video/')) {
          setLiveVideoUrl(vData);
        } else if (frames[0]) {
          setLiveVideoUrl(frames[0]);
        }
      };
      reader.readAsDataURL(file);
    } catch {
      setCameraNotice(
        'वीडियो प्रोसेस नहीं हो पाया। कृपया 3 सेकंड का लाइव वीडियो रिकॉर्ड करें या 3-एंगल स्कैन लें।'
      );
    }
  };

  const clearRecordingTimers = useCallback(() => {
    if (recordTimerRef.current) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (frameSampleTimerRef.current) {
      window.clearInterval(frameSampleTimerRef.current);
      frameSampleTimerRef.current = null;
    }
  }, []);

  const applyTorchState = useCallback(
    async (enable: boolean): Promise<boolean> => {
      const track = videoTrackRef.current;
      if (!track) return false;
      try {
        const caps = track.getCapabilities?.() as
          | (MediaTrackCapabilities & { torch?: boolean })
          | undefined;
        if (caps && caps.torch === false) {
          setTorchSupported(false);
          return false;
        }
        await track.applyConstraints({
          advanced: [{ torch: enable } as MediaTrackConstraintSet],
        });
        setTorchSupported(true);
        setTorchOn(enable);
        return true;
      } catch {
        setTorchSupported(false);
        setTorchOn(false);
        return false;
      }
    },
    []
  );

  const stopCameraStream = useCallback(() => {
    clearRecordingTimers();
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore recorder stop errors on teardown
      }
    }
    mediaRecorderRef.current = null;
    setIsRecording(false);

    if (videoTrackRef.current) {
      try {
        void videoTrackRef.current.applyConstraints({
          advanced: [{ torch: false } as MediaTrackConstraintSet],
        });
      } catch {
        // Ignore torch off errors
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    videoTrackRef.current = null;
    setTorchOn(false);
    setCameraReady(false);
  }, [clearRecordingTimers]);

  // Start rear live camera + auto-enable torch for Steps 1, 2, 3
  const startLiveRearCamera = useCallback(async () => {
    stopCameraStream();
    setCameraError('');
    setCameraNotice('');

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      setCameraError(
        'आपका ब्राउज़र लाइव कैमरा स्ट्रीम सपोर्ट नहीं करता। आप नीचे दिए गए "लाइव कैमरा फ़ोटो लें" बटन से सीधे रियर कैमरा खोल सकते हैं।'
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0] || null;
      videoTrackRef.current = track;

      const videoEl = videoRef.current;
      if (videoEl) {
        videoEl.srcObject = stream;
        try {
          await videoEl.play();
        } catch {
          // Wait for loadedmetadata
        }
      }
      setCameraReady(true);

      // Auto-activate rear flashlight/torch after camera stabilizes
      window.setTimeout(async () => {
        const enabled = await applyTorchState(true);
        if (!enabled) {
          setCameraNotice(
            '💡 यदि फ़ोन ऑटो-टॉर्च ब्लॉक कर रहा है तो ऊपर "🔦 टॉर्च" दबाएं या अच्छी रोशनी में दिखाएं।'
          );
        }
      }, 450);
    } catch {
      setCameraError(
        'लाइव कैमरा प्रीव्यू चालू नहीं हो सका। कृपया ब्राउज़र में Camera Permission (Allow) दें या नीचे दिए कैमरे वाले बटन से सीधे फ़ोटो लें।'
      );
    }
  }, [applyTorchState, stopCameraStream]);

  const stepConfigsRef = useRef(stepConfigs);
  const startLiveRearCameraRef = useRef(startLiveRearCamera);
  const stopCameraStreamRef = useRef(stopCameraStream);
  useEffect(() => {
    stepConfigsRef.current = stepConfigs;
  }, [stepConfigs]);
  useEffect(() => {
    startLiveRearCameraRef.current = startLiveRearCamera;
  }, [startLiveRearCamera]);
  useEffect(() => {
    stopCameraStreamRef.current = stopCameraStream;
  }, [stopCameraStream]);

  // Camera lifecycle reacts strictly to `step` changes only (never verification state updates)
  useEffect(() => {
    if (step === 4 || stepLockedTo4Ref.current) {
      stopCameraStreamRef.current();
      return;
    }
    if (step === 1 || step === 2 || step === 3) {
      if (!streamRef.current) {
        void startLiveRearCameraRef.current();
      }
      const promptCfg = stepConfigsRef.current[step];
      speakFieldRef.current(
        `live-inspect-step-${step}`,
        promptCfg.speechHindi,
        false
      );
    }
  }, [step]);

  useEffect(() => {
    return () => {
      stopCameraStreamRef.current();
      stopVoiceRef.current();
    };
  }, []);

  const handleToggleTorch = async () => {
    const next = !torchOn;
    const ok = await applyTorchState(next);
    if (!ok && next) {
      setCameraNotice(
        '⚠️ इस डिवाइस/ब्राउज़र में टॉर्च API उपलब्ध नहीं है। कृपया तेज़ रोशनी में फ़ोटो/वीडियो लें।'
      );
    } else {
      setCameraNotice('');
    }
  };

  const handleCaptureStepPhoto = (targetStep: 1 | 2 | 3) => {
    const videoEl = videoRef.current;
    if (!videoEl || !cameraReady) return;
    const captured = captureVideoFrameCompressed(videoEl, 640, 0.6);
    if (!captured) {
      setCameraNotice('कैमरा तैयार हो रहा है, 1 सेकंड रुककर दोबारा टैप करें।');
      return;
    }
    setCameraNotice('');
    if (targetStep === 1) {
      setStep1Photo(captured);
      speakField(
        'step1-captured',
        reasonMode === 'size_change'
          ? 'बहुत बढ़िया! पूरा सामान व टैग फ़ोटो सेव हो गया। अब Step 2 पर जाएं।'
          : 'पूरा सामान कैद हो गया है। अब अगले चरण पर जाएं दबाएं।',
        false
      );
    } else if (targetStep === 2) {
      setStep2Photo(captured);
      speakField(
        'step2-photo-captured',
        reasonMode === 'size_change'
          ? 'तुलना फ़ोटो सेव हो गई है। अब छोटा लाइव वीडियो रिकॉर्ड करें या Step 3 पर बढ़ें।'
          : 'पास से फ़ोटो ले ली गई है। अब छोटा लाइव वीडियो रिकॉर्ड करें।',
        false
      );
    } else {
      setStep3Photo(captured);
      speakField(
        'step3-captured',
        'बहुत बढ़िया! तीनों चरण पूरे हो गए हैं। अब टीम जाँच रिपोर्ट देखने के लिए बटन दबाएं।',
        false
      );
    }
  };

  // Real multi-frame live camera burst scan (for devices where MediaRecorder isn't available or user wants fast live scan)
  const handleCaptureLiveBurstFrames = async () => {
    const videoEl = videoRef.current;
    if (!videoEl || !cameraReady || burstCapturing) return;
    setBurstCapturing(true);
    setCameraNotice('');
    try {
      const frames: string[] = [];
      for (let i = 0; i < 3; i++) {
        const shot = captureVideoFrameCompressed(videoEl, 640, 0.6);
        if (shot) frames.push(shot);
        if (i < 2) {
          await new Promise((r) => window.setTimeout(r, 550));
        }
      }
      if (frames.length > 0) {
        setVideoKeyFrames(frames);
        setVideoDurationSec(3);
        if (!step2Photo) setStep2Photo(frames[0]);
        speakField(
          'step2-burst-done',
          'लाइव 3-एंगल स्कैन सेव हो गया है! अब आप Step 3 पर जा सकते हैं।',
          false
        );
      } else {
        setCameraNotice('कैमरे से फ्रेम नहीं मिल सका। कृपया दोबारा टैप करें।');
      }
    } finally {
      setBurstCapturing(false);
    }
  };

  const stopLiveVideoRecording = useCallback(() => {
    clearRecordingTimers();
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors
      }
    }
    setIsRecording(false);
  }, [clearRecordingTimers]);

  const startLiveVideoRecording = async () => {
    if (!streamRef.current || isRecording) return;
    if (typeof MediaRecorder === 'undefined') {
      await handleCaptureLiveBurstFrames();
      return;
    }

    setCameraNotice('');
    setLiveVideoUrl('');
    setRecordingSec(0);
    recordedChunksRef.current = [];
    sampledFramesRef.current = [];

    if (videoRef.current) {
      const firstFrame = captureVideoFrameCompressed(videoRef.current, 600, 0.74);
      if (firstFrame) sampledFramesRef.current.push(firstFrame);
    }

    const preferredMimeTypes = [
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4',
    ];
    const supportedMime =
      preferredMimeTypes.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';

    try {
      const recorder = supportedMime
        ? new MediaRecorder(streamRef.current, {
            mimeType: supportedMime,
            videoBitsPerSecond: 260_000,
          })
        : new MediaRecorder(streamRef.current, {
            videoBitsPerSecond: 260_000,
          });

      const startedAt = Date.now();
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        clearRecordingTimers();
        setIsRecording(false);
        const totalSec = Math.max(
          2,
          Math.round((Date.now() - startedAt) / 1000)
        );
        setVideoDurationSec(totalSec);

        if (videoRef.current && sampledFramesRef.current.length < 3) {
          const endFrame = captureVideoFrameCompressed(
            videoRef.current,
            600,
            0.74
          );
          if (endFrame) sampledFramesRef.current.push(endFrame);
        }
        const framesCaptured = sampledFramesRef.current.slice(0, 3);
        if (framesCaptured.length > 0) {
          setVideoKeyFrames(framesCaptured);
          if (!step2Photo) setStep2Photo(framesCaptured[0]);
        }

        const mimeOut = recorder.mimeType || supportedMime || 'video/webm';
        const blob = new Blob(recordedChunksRef.current, { type: mimeOut });
        if (blob.size < 100) {
          if (framesCaptured.length > 0) {
            speakField(
              'step2-frames-done',
              'लाइव कैमरा फ्रेम सेव हो गए हैं। अब आप Step 3 पर जा सकते हैं।',
              false
            );
          } else {
            setCameraNotice(
              'वीडियो रिकॉर्डिंग पूरी नहीं हुई। कृपया 3-एंगल लाइव स्कैन या दोबारा रिकॉर्डिंग करें।'
            );
          }
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          setLiveVideoUrl(dataUrl);
          speakField(
            'step2-video-done',
            'लाइव वीडियो रिकॉर्ड हो गया है! अब चरण तीन पर जाएं।',
            false
          );
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(400);
      setIsRecording(true);
      speakField(
        'step2-video-start',
        reasonMode === 'size_change'
          ? 'रिकॉर्डिंग शुरू हो गई है। सामान को तीन से आठ सेकंड तक धीरे-धीरे घुमाकर दिखाएं।'
          : 'वीडियो रिकॉर्डिंग शुरू हो गई है। कृपया सामान और समस्या को कैमरे के सामने घुमाकर दिखाएं।',
        false
      );

      frameSampleTimerRef.current = window.setInterval(() => {
        if (videoRef.current && sampledFramesRef.current.length < 3) {
          const frame = captureVideoFrameCompressed(
            videoRef.current,
            600,
            0.72
          );
          if (frame) {
            sampledFramesRef.current.push(frame);
          }
        }
      }, 1500);

      recordTimerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - startedAt) / 1000);
        setRecordingSec(elapsed);
        if (elapsed >= 12) {
          stopLiveVideoRecording();
        }
      }, 350);
    } catch {
      setIsRecording(false);
      await handleCaptureLiveBurstFrames();
    }
  };

  const buildAiGuardVerdictSpeech = useCallback(
    (res: GeminiInspectApiResult): string => {
      const isMismatched =
        res.productMatchStatus === 'mismatched' ||
        res.conditionStatus === 'wrong_item';
      if (reasonMode === 'wrong_item') {
        if (isMismatched) {
          return 'पुष्टि हुई: वास्तव में ऑर्डर से दूसरा सामान आया है। आपका रिटर्न या एक्सचेंज स्वीकार कर लिया गया है। पिकअप के समय ZivkoShop डिलीवरी पार्टनर भी सामान की जाँच करेगा। अब नीचे सबमिट बटन दबाएं।';
        }
        return 'कैमरे में वही सामान दिख रहा है जो आपने ऑर्डर किया था। कृपया कारण बदलें या सही सामान दिखाएं।';
      }
      if (isMismatched) {
        return `ZivkoShop क्वालिटी टीम चेतावनी! यह दूसरा सामान है और हमारे स्टोर से भेजा गया सामान नहीं है। ऑर्डर किए गए ${itemTitle} से मेल नहीं खाता। कृपया सही सामान की लाइव फ़ोटो दोबारा लें।`;
      }
      const matchPart = 'सही सामान है। यह हमारा ही असली सामान है।';
      const detailPart =
        reasonMode === 'size_change'
          ? res.reasonAlignmentHindi ||
            'सामान बिल्कुल नया और टैग सुरक्षित है, साइज़ बदलने के लिए तैयार है।'
          : res.hasDefectOrDamage
            ? `स्थिति: ${res.defectDetailsHindi}।`
            : 'सामान साफ़ और सही हालत में है।';
      const nextStepPart =
        requestType === 'exchange' && !res.hasDefectOrDamage
          ? 'अब नीचे नया साइज़ या रंग चुनकर एक्सचेंज कन्फर्म करें।'
          : res.aiVerdictOption === 'Return Approve'
            ? 'अब नीचे रिपोर्ट सबमिट करें बटन दबाएं।'
            : 'कृपया नीचे रिपोर्ट देखें और सबमिट बटन दबाएं।';
      return `ZivkoShop टीम रिपोर्ट। ${matchPart} ${detailPart} ${nextStepPart}`;
    },
    [itemTitle, reasonMode, requestType]
  );

  const hasStep2Media = Boolean(
    step2Photo && (liveVideoUrl || videoKeyFrames.length > 0)
  );
  const canProceedFromStep1 = Boolean(step1Photo);
  const canProceedFromStep2 = Boolean(step2Photo);
  const canProceedFromStep3 = Boolean(step3Photo);

  // Ultra-fast 1-shot Quality Check: sends ONLY 2 tiny <=400px JPEG images (<40KB each):
  // 1) Original ordered product photo, 2) Step 1 live photo (NEVER raw video or Step 2/3 photos)
  const runGeminiInspection = useCallback(async () => {
    if (!step1Photo || inspectionInFlightRef.current) return;
    inspectionInFlightRef.current = true;
    stepLockedTo4Ref.current = true;
    setStep(4);
    setInspecting(true);
    setInspectStage('compressing');
    setInspectError('');
    setAiResult(null);
    mismatchNotifiedRef.current = false;

    const controller = new AbortController();
    const requestTimer = window.setTimeout(() => controller.abort(), 22000);

    try {
      const [compressedRefImage, compressedStep1] = await Promise.all([
        resolvedRefImage
          ? compressImageForAiPayload(resolvedRefImage, 400, 0.5)
          : Promise.resolve(''),
        compressImageForAiPayload(step1Photo, 400, 0.5),
      ]);

      setInspectStage('comparing');

      const response = await fetch('/api/gemini/live-return-inspect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          orderId: order.orderId,
          requestType,
          reason,
          reasonMode,
          itemTitle,
          brand: resolvedBrand || undefined,
          orderedSize: orderedSize || undefined,
          orderedColor: orderedColor || undefined,
          orderedPrice: resolvedPrice || undefined,
          preferredSize: selectedNewSize || preferredSize,
          preferredColor: selectedNewColor || preferredColor,
          productCategory: productCategory || undefined,
          orderedProductImage: compressedRefImage || undefined,
          inspectorRole: 'customer',
          fullItemPhoto: compressedStep1,
        }),
      });

      setInspectStage('verdict');
      const json = (await response.json()) as {
        ok?: boolean;
        error?: string;
        data?: GeminiInspectApiResult;
      };
      if (!response.ok || !json.ok || !json.data) {
        throw new Error('जाँच पूरी नहीं हो सकी। कृपया दोबारा प्रयास करें।');
      }

      setAiResult(json.data);
      const greetingMsg: LiveInspectionChatMessage = {
        role: 'ai',
        text: json.data.aiGreetingHindi,
        timestamp: nowTimeLabel(),
      };
      setChatLog([greetingMsg]);
      speakFieldRef.current(
        'ai-inspection-result',
        buildAiGuardVerdictSpeech(json.data),
        true
      );

      // Only notify fraud mismatch alert when reason is NOT "Wrong Item Received"
      if (
        reasonMode !== 'wrong_item' &&
        (json.data.productMatchStatus === 'mismatched' ||
          json.data.conditionStatus === 'wrong_item') &&
        onMismatchAlertRef.current &&
        !mismatchNotifiedRef.current
      ) {
        mismatchNotifiedRef.current = true;
        onMismatchAlertRef.current({
          orderId: order.orderId,
          reason,
          observedHindi:
            json.data.visibleItemObservedHindi ||
            json.data.damageObservedHindi ||
            'यह हमारे स्टोर से भेजा गया सामान नहीं है।',
          livePhoto: compressedStep1,
        });
      }
    } catch {
      setInspectError('जाँच पूरी नहीं हो सकी। कृपया दोबारा प्रयास करें।');
    } finally {
      window.clearTimeout(requestTimer);
      inspectionInFlightRef.current = false;
      setInspecting(false);
    }
  }, [
    step1Photo,
    order.orderId,
    requestType,
    reason,
    reasonMode,
    itemTitle,
    resolvedBrand,
    orderedSize,
    orderedColor,
    resolvedPrice,
    selectedNewSize,
    preferredSize,
    selectedNewColor,
    preferredColor,
    productCategory,
    resolvedRefImage,
    buildAiGuardVerdictSpeech,
  ]);

  useEffect(() => {
    if (
      step === 4 &&
      !aiResult &&
      !inspecting &&
      !inspectError &&
      !inspectionInFlightRef.current
    ) {
      void runGeminiInspection();
    }
  }, [step, aiResult, inspecting, inspectError, runGeminiInspection]);

  const handleSendChatMessage = async (customText?: string) => {
    const text = (customText ?? chatInput).trim();
    if (!text || chatBusy) return;

    const userMsg: LiveInspectionChatMessage = {
      role: 'customer',
      text,
      timestamp: nowTimeLabel(),
    };
    const nextHistory = [...chatLog, userMsg];
    setChatLog(nextHistory);
    if (!customText) setChatInput('');
    setChatBusy(true);

    try {
      const response = await fetch('/api/gemini/live-return-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.orderId,
          productDetails: productDetailsSummary,
          brand: resolvedBrand || undefined,
          orderedSize: orderedSize || undefined,
          orderedColor: orderedColor || undefined,
          reasonMode,
          requestType,
          reason,
          customerMessage: text,
          history: nextHistory,
          inspectionSummary:
            aiResult?.visibleItemObservedHindi ||
            aiResult?.damageObservedHindi ||
            '',
          defectCloseUpPhoto: step2Photo || step1Photo,
        }),
      });
      const json = (await response.json()) as {
        ok?: boolean;
        data?: { replyHindi?: string; updatedAdminNote?: string };
      };
      const replyText =
        json.data?.replyHindi?.trim() ||
        'धन्यवाद! मैंने आपकी जानकारी नोट कर ली है। अब आप अपनी रिपोर्ट सबमिट कर सकते हैं।';
      if (json.data?.updatedAdminNote?.trim()) {
        setUpdatedAdminNote(json.data.updatedAdminNote.trim());
      }
      setChatLog((prev) => [
        ...prev,
        { role: 'ai', text: replyText, timestamp: nowTimeLabel() },
      ]);
      speakField(`ai-chat-${Date.now()}`, replyText, false);
    } catch {
      setChatLog((prev) => [
        ...prev,
        {
          role: 'ai',
          text: 'आपका संदेश जुड़ गया है। अब नीचे "सबमिट" बटन दबाएं।',
          timestamp: nowTimeLabel(),
        },
      ]);
    } finally {
      setChatBusy(false);
    }
  };

  const handleRetakeForWrongItem = () => {
    stepLockedTo4Ref.current = false;
    setAiResult(null);
    setInspectError('');
    setChatLog([]);
    setStep1Photo('');
    setStep2Photo('');
    setStep3Photo('');
    setLiveVideoUrl('');
    setVideoKeyFrames([]);
    setStep(1);
  };

  const handleFinalSubmit = () => {
    const resolvedStep2 = step2Photo || videoKeyFrames[0] || step1Photo;
    if (!step1Photo || !resolvedStep2 || !step3Photo || !aiResult) return;
    const isItemMismatched =
      aiResult.productMatchStatus === 'mismatched' ||
      aiResult.conditionStatus === 'wrong_item';
    const isWrongItemReason = reasonMode === 'wrong_item';
    const isWrongItemConfirmed = isWrongItemReason && isItemMismatched;
    const isWrongItemRejectedMatch = isWrongItemReason && !isItemMismatched;
    const isFraudMismatchBlock = !isWrongItemReason && isItemMismatched;
    if (isFraudMismatchBlock || isWrongItemRejectedMatch) {
      return;
    }
    const nowLabel = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    const swapLabelParts = [selectedNewSize.trim(), selectedNewColor.trim()]
      .filter(Boolean)
      .join(' · ');
    const oldLabelParts = [orderedSize, orderedColor].filter(Boolean).join(' · ');
    const finalSizeNote =
      requestType === 'exchange' && swapLabelParts
        ? ` [Exchange: ${oldLabelParts || 'Original'} -> ${swapLabelParts}]`
        : '';
    const combinedAdminSummary = `${
      updatedAdminNote
        ? `${aiResult.adminSummaryHindi} (${updatedAdminNote})`
        : aiResult.adminSummaryHindi
    }${finalSizeNote}`;

    const orderedItemSummary =
      aiResult.orderedSummaryHindi ||
      [
        resolvedBrand,
        itemTitle,
        orderedColor,
        orderedSize,
        resolvedPrice > 0 ? formatINR(resolvedPrice) : '',
      ]
        .filter(Boolean)
        .join(' · ');

    onCompleteInspection({
      mode: 'live_camera_only',
      fullItemPhotoUrl: step1Photo,
      defectCloseUpPhotoUrl: resolvedStep2,
      tagPackagingPhotoUrl: step3Photo,
      liveVideoDataUrl:
        liveVideoUrl && liveVideoUrl.startsWith('data:video/')
          ? liveVideoUrl
          : undefined,
      videoDurationSec: videoDurationSec || 5,
      conditionStatus: aiResult.conditionStatus,
      conditionLabelHindi: aiResult.conditionLabelHindi,
      aiRecommendation: aiResult.aiRecommendation,
      detectedCategoryHindi: aiResult.detectedCategoryHindi,
      productMatchStatus: aiResult.productMatchStatus,
      hasDefectOrDamage: aiResult.hasDefectOrDamage,
      defectDetailsHindi: aiResult.defectDetailsHindi,
      aiVerdictOption: aiResult.aiVerdictOption,
      verdictHeadlineHindi: aiResult.verdictHeadlineHindi,
      visibleItemObservedHindi: aiResult.visibleItemObservedHindi,
      reasonAlignmentHindi: aiResult.reasonAlignmentHindi,
      orderedProductImageUrl: resolvedRefImage || undefined,
      orderedItemSummaryHindi: orderedItemSummary || undefined,
      isWrongItemConfirmed,
      requiresPhysicalPickupCheck: isWrongItemConfirmed,
      selectedNewSize:
        requestType === 'exchange'
          ? selectedNewSize.trim() || undefined
          : undefined,
      selectedNewColor:
        requestType === 'exchange'
          ? selectedNewColor.trim() || undefined
          : undefined,
      confidenceScore: aiResult.confidenceScore,
      tagAndPackagingVisible: aiResult.tagAndPackagingVisible,
      damageObservedHindi: aiResult.damageObservedHindi,
      adminSummaryHindi: combinedAdminSummary,
      chatLog,
      inspectedAt: nowLabel,
      triggeredBy,
    });
  };

  const canJumpToStep = (targetStep: InspectionStep): boolean => {
    if (targetStep === 1) return true;
    if (targetStep === 2) return canProceedFromStep1;
    if (targetStep === 3) return canProceedFromStep1 && canProceedFromStep2;
    return canProceedFromStep1 && canProceedFromStep2 && canProceedFromStep3;
  };

  const progressTabs: Array<{
    num: InspectionStep;
    label: string;
    done: boolean;
  }> = [
    { num: 1, label: stepConfigs[1].pillLabel, done: Boolean(step1Photo) },
    {
      num: 2,
      label: stepConfigs[2].pillLabel,
      done: Boolean(step2Photo && (liveVideoUrl || videoKeyFrames.length > 0)),
    },
    { num: 3, label: stepConfigs[3].pillLabel, done: Boolean(step3Photo) },
    { num: 4, label: '4. टीम जाँच रिपोर्ट', done: Boolean(aiResult) },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="ZivkoShop Live Quality Check Camera"
      className="fixed inset-0 z-[120] bg-slate-950 text-white flex flex-col overflow-hidden"
    >
      {/* Top Bar */}
      <div className="px-3 sm:px-5 py-2.5 bg-gradient-to-r from-[#3E2723] via-[#4A148C] to-[#880E4F] border-b border-white/15 flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="px-2 py-0.5 rounded-full bg-[#FACC15] text-slate-950 text-[10px] font-black inline-flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              <span>ZivkoShop Live Quality Check</span>
            </span>
            <span className="px-2 py-0.5 rounded-full bg-red-600/90 text-white text-[10px] font-extrabold">
              🚫 गैलरी बंद (Live Only)
            </span>
          </div>
          <h2 className="font-display font-extrabold text-xs sm:text-base truncate mt-0.5">
            Order #{order.orderId} ·{' '}
            {reasonMode === 'size_change'
              ? 'साइज़ / कलर एक्सचेंज जाँच'
              : reasonMode === 'wrong_item'
                ? 'गलत सामान मिलान जाँच'
                : requestType === 'exchange'
                  ? 'Live Exchange Check'
                  : 'Live Return Check'}
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={toggleVoice}
            className={`h-8 sm:h-9 px-2.5 rounded-xl text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer touch-manipulation ${
              voiceEnabled
                ? 'bg-emerald-500 text-slate-950'
                : 'bg-white/15 text-white'
            }`}
            title="Hindi Voice Guide ON/OFF"
          >
            <Volume2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">
              {voiceEnabled ? 'वॉइस ON' : 'वॉइस OFF'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              stopCameraStream();
              onClose();
            }}
            aria-label="Close Live Quality Check"
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer touch-manipulation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Interactive 4-Step Progress Bar */}
      <div className="px-2.5 sm:px-5 py-1.5 bg-slate-900 border-b border-slate-800 grid grid-cols-4 gap-1 text-[10px] sm:text-xs font-extrabold shrink-0">
        {progressTabs.map((item) => {
          const allowed = canJumpToStep(item.num);
          return (
            <button
              key={item.num}
              type="button"
              disabled={!allowed || isRecording || inspecting}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!allowed) return;
                stepLockedTo4Ref.current = item.num === 4;
                setStep(item.num);
              }}
              className={`px-1.5 py-1.5 rounded-lg text-center truncate border transition-colors touch-manipulation ${
                step === item.num
                  ? 'bg-[#FACC15] text-slate-950 border-yellow-300'
                  : item.done
                    ? 'bg-emerald-900/70 text-emerald-200 border-emerald-500/50 cursor-pointer'
                    : allowed
                      ? 'bg-slate-800 text-slate-200 border-slate-600 cursor-pointer'
                      : 'bg-slate-800/60 text-slate-500 border-slate-800 cursor-not-allowed'
              }`}
            >
              {item.done && step !== item.num ? '✓ ' : ''}
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Exact Ordered Product Context Reference Strip (Visible in Steps 1-3 & 4) */}
      <div className="px-3 sm:px-5 py-2 bg-slate-900/95 border-b border-slate-800 flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {resolvedRefImage ? (
            <img
              src={resolvedRefImage}
              alt={itemTitle}
              className="w-11 h-11 rounded-lg object-cover border border-slate-600 shrink-0 bg-white"
              loading="lazy"
              decoding="async"
            />
          ) : (
            <div className="w-11 h-11 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
              <Tag className="w-4 h-4 text-[#FACC15]" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="text-xs font-extrabold text-white truncate max-w-[200px] sm:max-w-md">
                {itemTitle}
              </p>
              {resolvedBrand && (
                <span className="px-1.5 py-0.5 rounded bg-indigo-500/25 border border-indigo-400/40 text-indigo-200 text-[10px] font-bold shrink-0">
                  {resolvedBrand}
                </span>
              )}
            </div>
            <p className="text-[10px] sm:text-[11px] text-slate-300 font-semibold truncate mt-0.5">
              {orderContextShort ? `${orderContextShort} · ` : ''}
              {resolvedPrice > 0 ? `${formatINR(resolvedPrice)} · ` : ''}
              कारण:{' '}
              <span className="text-[#FACC15] font-bold">{reason}</span>
            </p>
          </div>
        </div>
        <span className="hidden sm:inline-flex px-2 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[10px] font-extrabold text-sky-300 shrink-0">
          ऑर्डर संदर्भ
        </span>
      </div>

      {/* STEPS 1, 2, 3: LIVE CAMERA + AUTO-TORCH + GUIDED CAPTURE */}
      {step !== 4 ? (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Guided Dynamic Hindi Prompt Banner */}
          <div className="px-3 sm:px-5 py-2 bg-indigo-950/90 border-b border-indigo-700/60 flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <p className="text-[10px] sm:text-[11px] font-black text-[#FACC15]">
                {stepConfigs[step].badge}
              </p>
              <p className="text-xs sm:text-sm font-extrabold text-white leading-snug mt-0.5">
                {stepConfigs[step].promptHindi}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                speakField(
                  `replay-step-${step}-${Date.now()}`,
                  stepConfigs[step].speechHindi,
                  true
                )
              }
              className="shrink-0 h-8 sm:h-9 px-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-[#FACC15] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>सुनें</span>
            </button>
          </div>

          {/* Scrollable Middle Area (Camera + Captured Previews) */}
          <div className="flex-1 overflow-y-auto min-h-0 flex flex-col">
            {/* Live Rear Camera Viewport */}
            <div className="relative bg-black h-[33vh] sm:h-[40vh] min-h-[195px] max-h-[340px] shrink-0 flex items-center justify-center overflow-hidden">
              {cameraError ? (
                <div className="p-4 text-center space-y-2.5 max-w-sm">
                  <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
                  <p className="text-xs font-bold text-amber-100 leading-relaxed">
                    {cameraError}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void startLiveRearCamera()}
                      className="px-3.5 py-2 rounded-xl bg-[#FACC15] text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>कैमरा दोबारा खोलें</span>
                    </button>
                    <label className="px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/30 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer">
                      <Camera className="w-3.5 h-3.5 text-[#FACC15]" />
                      <span>📸 लाइव कैमरा फ़ोटो लें (Step {step})</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="sr-only"
                        onChange={(e) => handleFallbackPhotoFile(step, e)}
                      />
                    </label>
                    {step === 2 && (
                      <label className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer">
                        <Video className="w-3.5 h-3.5" />
                        <span>🎥 लाइव वीडियो रिकॉर्ड करें (2B)</span>
                        <input
                          type="file"
                          accept="video/*"
                          capture="environment"
                          className="sr-only"
                          onChange={(e) => void handleFallbackLiveVideoFile(e)}
                        />
                      </label>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="w-full h-full object-cover"
                  />

                  {/* Top Overlay Controls: Torch Toggle & REC Indicator */}
                  <div className="absolute top-2.5 inset-x-3 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleTorch()}
                      className={`h-8 px-3 rounded-full text-[11px] font-extrabold inline-flex items-center gap-1.5 shadow-lg border cursor-pointer transition-colors ${
                        torchOn
                          ? 'bg-[#FACC15] text-slate-950 border-yellow-200'
                          : 'bg-slate-900/80 text-white border-white/25'
                      }`}
                    >
                      {torchOn ? (
                        <>
                          <Flashlight className="w-3.5 h-3.5" />
                          <span>🔦 टॉर्च चालू</span>
                        </>
                      ) : (
                        <>
                          <FlashlightOff className="w-3.5 h-3.5" />
                          <span>
                            {torchSupported === false
                              ? '🔦 टॉर्च नहीं'
                              : '🔦 टॉर्च चालू करें'}
                          </span>
                        </>
                      )}
                    </button>

                    {isRecording && (
                      <span className="px-3 py-1 rounded-full bg-red-600 text-white text-xs font-mono font-black inline-flex items-center gap-1.5 animate-pulse shadow-lg">
                        <span className="w-2 h-2 rounded-full bg-white" />
                        REC {String(recordingSec).padStart(2, '0')}s / 12s
                      </span>
                    )}
                  </div>

                  {/* Guiding Frame Box */}
                  {cameraReady && (
                    <div className="pointer-events-none absolute inset-4 rounded-2xl border-2 border-dashed border-[#FACC15]/80 flex items-end justify-center pb-1.5">
                      <span className="px-2.5 py-0.5 rounded-md bg-slate-950/85 text-[10px] sm:text-[11px] font-extrabold text-[#FACC15] text-center">
                        {stepConfigs[step].titleHindi}
                      </span>
                    </div>
                  )}

                  {!cameraReady && (
                    <div className="absolute inset-0 bg-slate-950/85 flex flex-col items-center justify-center gap-2">
                      <Loader2 className="w-7 h-7 animate-spin text-[#FACC15]" />
                      <span className="text-xs font-bold text-slate-200">
                        रियर कैमरा और टॉर्च चालू हो रही है...
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Capture Action Previews & Capture Buttons */}
            <div className="p-3 sm:p-4 bg-slate-900 border-t border-slate-800 space-y-2.5 flex-1">
              {cameraNotice && (
                <p className="text-[11px] font-bold text-amber-200 bg-amber-500/15 border border-amber-400/30 rounded-xl px-3 py-1.5">
                  {cameraNotice}
                </p>
              )}

              {/* STEP 1 CONTROLS */}
              {step === 1 && (
                <div className="space-y-2.5">
                  {step1Photo && (
                    <div className="flex items-center gap-3 p-2 rounded-xl bg-emerald-950/60 border border-emerald-500/50">
                      <img
                        src={step1Photo}
                        alt="Step 1 Live Capture"
                        className="w-14 h-14 rounded-lg object-cover border border-emerald-400 shrink-0"
                        loading="lazy"
                        decoding="async"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-extrabold text-emerald-300 flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>
                            {reasonMode === 'size_change'
                              ? '✅ Step 1: पूरा सामान व टैग फ़ोटो तैयार'
                              : '✅ Step 1: पूरा सामान लाइव फ़ोटो तैयार'}
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-300 mt-0.5">
                          यदि फ़ोटो धुंधली हो तो दोबारा लें, वरना नीचे से Step 2 पर जाएं।
                        </p>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={!cameraReady || Boolean(cameraError)}
                    onClick={() => handleCaptureStepPhoto(1)}
                    className="w-full min-h-[46px] px-4 rounded-xl bg-[#FACC15] hover:bg-yellow-300 disabled:opacity-50 text-slate-950 font-display font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
                  >
                    <Camera className="w-4 h-4" />
                    <span>
                      {step1Photo
                        ? stepConfigs[1].retakeButtonLabel
                        : stepConfigs[1].captureButtonLabel}
                    </span>
                  </button>
                </div>
              )}

              {/* STEP 2 CONTROLS */}
              {step === 2 && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div
                      className={`p-2 rounded-xl border ${
                        step2Photo
                          ? 'bg-emerald-950/60 border-emerald-500/60'
                          : 'bg-slate-800 border-slate-700'
                      }`}
                    >
                      <p className="text-[11px] font-extrabold text-white">
                        {reasonMode === 'size_change'
                          ? '2A. तुलना फ़ोटो *'
                          : reasonMode === 'wrong_item'
                            ? '2A. लेबल / अंतर फ़ोटो *'
                            : '2A. पास से लाइव फ़ोटो *'}
                      </p>
                      {step2Photo ? (
                        <div className="mt-1 flex items-center gap-2">
                          <img
                            src={step2Photo}
                            alt="Step 2 Live Photo"
                            className="w-10 h-10 rounded-lg object-cover border border-emerald-400"
                            loading="lazy"
                            decoding="async"
                          />
                          <span className="text-[11px] font-bold text-emerald-300">
                            ✅ कैप्चर हो गई
                          </span>
                        </div>
                      ) : (
                        <p className="text-[10px] text-slate-400 mt-1">
                          नीचे फ़ोटो बटन दबाएं
                        </p>
                      )}
                    </div>

                    <div
                      className={`p-2 rounded-xl border ${
                        liveVideoUrl || videoKeyFrames.length > 0
                          ? 'bg-emerald-950/60 border-emerald-500/60'
                          : 'bg-slate-800 border-slate-700'
                      }`}
                    >
                      <p className="text-[11px] font-extrabold text-white">
                        2B. लाइव वीडियो / 3-एंगल स्कैन
                      </p>
                      {liveVideoUrl ? (
                        <p className="text-[11px] font-bold text-emerald-300 mt-1.5">
                          ✅ {videoDurationSec}s वीडियो सेव
                        </p>
                      ) : videoKeyFrames.length > 0 ? (
                        <p className="text-[11px] font-bold text-emerald-300 mt-1.5">
                          ✅ {videoKeyFrames.length} लाइव एंगल सेव
                        </p>
                      ) : isRecording ? (
                        <p className="text-[11px] font-black text-red-400 mt-1.5">
                          ● रिकॉर्डिंग ({recordingSec}s / 12s)
                        </p>
                      ) : (
                        <p className="text-[10px] text-slate-400 mt-1">
                          3–10s वीडियो या 3-एंगल लें
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={
                        !cameraReady ||
                        isRecording ||
                        burstCapturing ||
                        Boolean(cameraError)
                      }
                      onClick={() => handleCaptureStepPhoto(2)}
                      className="min-h-[44px] px-3 rounded-xl bg-[#FACC15] hover:bg-yellow-300 disabled:opacity-50 text-slate-950 font-display font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                    >
                      <Camera className="w-4 h-4" />
                      <span>
                        {step2Photo
                          ? stepConfigs[2].retakeButtonLabel
                          : stepConfigs[2].captureButtonLabel}
                      </span>
                    </button>

                    {isRecording ? (
                      <button
                        type="button"
                        disabled={recordingSec < 3}
                        onClick={stopLiveVideoRecording}
                        className="min-h-[44px] px-3 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-red-900/70 disabled:text-red-200 text-white font-display font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                      >
                        <Square className="w-4 h-4" />
                        <span>
                          {recordingSec < 3
                            ? `रिकॉर्ड हो रहा है... (${3 - recordingSec}s रुकें)`
                            : `⏹️ वीडियो सेव करें (${recordingSec}s)`}
                        </span>
                      </button>
                    ) : (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          disabled={
                            !cameraReady || burstCapturing || Boolean(cameraError)
                          }
                          onClick={() => void startLiveVideoRecording()}
                          className="flex-1 min-h-[44px] px-3 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-display font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer touch-manipulation"
                        >
                          <Video className="w-4 h-4 shrink-0" />
                          <span>
                            {liveVideoUrl
                              ? '🔄 वीडियो दोबारा'
                              : '🎥 2B. लाइव वीडियो (3–10s)'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={
                            !cameraReady || burstCapturing || Boolean(cameraError)
                          }
                          onClick={() => void handleCaptureLiveBurstFrames()}
                          title="बिना वीडियो रिकॉर्ड किए तेज़ 3-एंगल लाइव स्कैन लें"
                          className="min-h-[44px] px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white font-extrabold text-[11px] inline-flex items-center justify-center cursor-pointer touch-manipulation shrink-0"
                        >
                          {burstCapturing ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            '⚡ 3-एंगल'
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* STEP 3 CONTROLS */}
              {step === 3 && (
                <div className="space-y-2.5">
                  {step3Photo && (
                    <div className="flex items-center gap-3 p-2 rounded-xl bg-emerald-950/60 border border-emerald-500/50">
                      <img
                        src={step3Photo}
                        alt="Step 3 Tag and Packaging"
                        className="w-14 h-14 rounded-lg object-cover border border-emerald-400 shrink-0"
                        loading="lazy"
                        decoding="async"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-extrabold text-emerald-300 flex items-center gap-1">
                          <CheckCircle2 className="w-4 h-4 shrink-0" />
                          <span>✅ Step 3: टैग / पैकिंग लाइव फ़ोटो तैयार</span>
                        </p>
                        <p className="text-[11px] text-slate-300 mt-0.5">
                          नीचे "टीम जाँच रिपोर्ट देखें" दबाकर ऑर्डर से मिलान करें।
                        </p>
                      </div>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={!cameraReady || Boolean(cameraError)}
                    onClick={() => handleCaptureStepPhoto(3)}
                    className="w-full min-h-[46px] px-4 rounded-xl bg-[#FACC15] hover:bg-yellow-300 disabled:opacity-50 text-slate-950 font-display font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
                  >
                    <Camera className="w-4 h-4" />
                    <span>
                      {step3Photo
                        ? stepConfigs[3].retakeButtonLabel
                        : stepConfigs[3].captureButtonLabel}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Sticky Bottom Navigation Footer (Never clipped on mobile!) */}
          <div className="px-3 sm:px-5 py-2.5 bg-slate-950 border-t border-slate-800 flex items-center gap-2 shrink-0">
            {step > 1 && (
              <button
                type="button"
                disabled={isRecording || burstCapturing}
                onClick={() => setStep((step - 1) as InspectionStep)}
                className="min-h-[46px] px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer touch-manipulation shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>पीछे</span>
              </button>
            )}

            {step === 1 && (
              <button
                type="button"
                disabled={!canProceedFromStep1}
                onClick={() => setStep(2)}
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white font-display font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed touch-manipulation"
              >
                <span>
                  {canProceedFromStep1
                    ? stepConfigs[1].nextButtonLabel
                    : 'पहले Step 1 लाइव फ़ोटो लें'}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" />
              </button>
            )}

            {step === 2 && (
              <button
                type="button"
                disabled={!canProceedFromStep2 || isRecording || burstCapturing}
                onClick={() => setStep(3)}
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white font-display font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed touch-manipulation"
              >
                <span>
                  {canProceedFromStep2
                    ? hasStep2Media
                      ? stepConfigs[2].nextButtonLabel
                      : `${stepConfigs[2].nextButtonLabel} (फ़ोटो तैयार ✓)`
                    : 'पहले ऊपर Step 2A फ़ोटो लें'}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0" />
              </button>
            )}

            {step === 3 && (
              <button
                type="button"
                disabled={!canProceedFromStep3}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  stepLockedTo4Ref.current = true;
                  setAiResult(null);
                  setInspectError('');
                  setStep(4);
                }}
                className="flex-1 min-h-[46px] px-4 rounded-xl bg-gradient-to-r from-indigo-500 to-fuchsia-600 hover:opacity-95 disabled:from-slate-800 disabled:to-slate-800 disabled:text-slate-500 text-white font-display font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed touch-manipulation"
              >
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>
                  {canProceedFromStep3
                    ? stepConfigs[3].nextButtonLabel
                    : 'पहले Step 3 टैग / पैकिंग फ़ोटो लें'}
                </span>
              </button>
            )}
          </div>
        </div>
      ) : (
        /* STEP 4: GEMINI AI ANALYSIS + ORDER VS LIVE COMPARISON + CONVERSATIONAL CHAT + SUBMIT */
        <div className="flex-1 overflow-y-auto bg-slate-950 p-3 sm:p-5 space-y-4">
          <div className="max-w-2xl mx-auto space-y-4 pb-6">
            {/* Step 4 Navigation & Captured Proof Strip */}
            <div className="p-3 rounded-2xl bg-slate-900 border border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-extrabold text-slate-200 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    STEP 4 / 4 · लाइव सबूत ({liveVideoUrl ? `${videoDurationSec || 5}s वीडियो + ` : `${Math.max(3, 2 + videoKeyFrames.length)} लाइव फ़ोटो`})
                  </span>
                </p>
                <button
                  type="button"
                  disabled={inspecting}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    stepLockedTo4Ref.current = false;
                    setStep(3);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-[11px] font-bold text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Step 3 बदलें</span>
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: stepConfigs[1].pillLabel, src: step1Photo },
                  { label: stepConfigs[2].pillLabel, src: step2Photo || step1Photo },
                  { label: stepConfigs[3].pillLabel, src: step3Photo },
                ].map((thumb) => (
                  <div
                    key={thumb.label}
                    className="rounded-xl overflow-hidden border border-slate-700 bg-slate-950"
                  >
                    <img
                      src={thumb.src}
                      alt={thumb.label}
                      className="w-full h-24 object-cover"
                      loading="lazy"
                      decoding="async"
                    />
                    <span className="block text-[10px] font-bold text-center py-1 text-slate-300 bg-slate-900 truncate px-1">
                      {thumb.label}
                    </span>
                  </div>
                ))}
              </div>
              {liveVideoUrl && (
                <div className="rounded-xl overflow-hidden border border-slate-700 bg-black">
                  <video
                    src={liveVideoUrl}
                    controls
                    playsInline
                    className="w-full max-h-44 object-contain"
                  />
                </div>
              )}
            </div>

            {/* Quality Check Verdict Card */}
            {inspecting ? (
              <div className="p-5 sm:p-6 rounded-2xl bg-indigo-950/60 border border-indigo-500/40 text-center space-y-3">
                <ShieldCheck className="w-10 h-10 text-[#FACC15] mx-auto animate-pulse" />
                <p className="font-display font-extrabold text-sm sm:text-base text-white">
                  {inspectStage === 'compressing'
                    ? 'जाँच हो रही है... (फ़ोटो तैयार हो रही है)'
                    : inspectStage === 'comparing'
                      ? 'जाँच हो रही है... (असली ऑर्डर से लाइव मिलान)'
                      : 'जाँच हो रही है... (फाइनल हिंदी रिपोर्ट)'}
                </p>
                <p className="text-xs text-indigo-200">
                  {`"${itemTitle}" (${orderedColor || 'Original'}${orderedSize ? ` · ${orderedSize}` : ''}) की सीधी तुलना हो रही है (वीडियो सिर्फ़ सबूत के लिए सुरक्षित है)।`}
                </p>
                <div className="w-full max-w-xs mx-auto h-2 rounded-full bg-slate-800 overflow-hidden">
                  <div
                    className={`h-full bg-gradient-to-r from-[#FACC15] to-emerald-400 transition-all duration-500 ${
                      inspectStage === 'compressing'
                        ? 'w-1/3'
                        : inspectStage === 'comparing'
                          ? 'w-3/4'
                          : 'w-11/12'
                    }`}
                  />
                </div>
                <Loader2 className="w-5 h-5 animate-spin text-[#FACC15] mx-auto" />
              </div>
            ) : inspectError ? (
              <div className="p-4 rounded-2xl bg-red-950/60 border border-red-500/60 space-y-3">
                <p className="text-xs sm:text-sm font-extrabold text-red-200">
                  ⚠️ {inspectError}
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    stepLockedTo4Ref.current = true;
                    setStep(4);
                    setInspectError('');
                    void runGeminiInspection();
                  }}
                  className="px-4 py-2 rounded-xl bg-[#FACC15] text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>दोबारा जाँच करें</span>
                </button>
              </div>
            ) : !aiResult ? (
              <div className="p-4 rounded-2xl bg-slate-900 border border-slate-700 text-center space-y-3">
                <p className="text-xs sm:text-sm font-extrabold text-slate-200">
                  लाइव क्वालिटी जाँच शुरू करने के लिए नीचे बटन दबाएं:
                </p>
                <button
                  type="button"
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    stepLockedTo4Ref.current = true;
                    setStep(4);
                    void runGeminiInspection();
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#FACC15] text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>जाँच करें</span>
                </button>
              </div>
            ) : (
              <>
                {(() => {
                  const isItemMismatched =
                    aiResult.productMatchStatus === 'mismatched' ||
                    aiResult.conditionStatus === 'wrong_item';
                  const isWrongItemReason = reasonMode === 'wrong_item';
                  const isWrongItemConfirmed =
                    isWrongItemReason && isItemMismatched;
                  const isWrongItemRejectedMatch =
                    isWrongItemReason && !isItemMismatched;
                  const isFraudMismatchBlock =
                    !isWrongItemReason && isItemMismatched;
                  const isExchangeEligible =
                    requestType === 'exchange' &&
                    !isFraudMismatchBlock &&
                    !isWrongItemRejectedMatch &&
                    !isWrongItemConfirmed &&
                    (!aiResult.hasDefectOrDamage || reasonMode === 'size_change') &&
                    aiResult.aiVerdictOption !== 'Reject';
                  const hasChosenSwapVariant = Boolean(
                    selectedNewSize.trim() || selectedNewColor.trim()
                  );
                  const chosenSwapSummary = [
                    selectedNewSize.trim(),
                    selectedNewColor.trim(),
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  const oldVariantSummary = [orderedSize, orderedColor]
                    .filter(Boolean)
                    .join(' · ');
                  const orderedDisplayLine =
                    aiResult.orderedSummaryHindi ||
                    [
                      resolvedBrand,
                      itemTitle,
                      orderedColor,
                      orderedSize,
                      resolvedPrice > 0 ? formatINR(resolvedPrice) : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                  const verdictHeadline = isWrongItemConfirmed
                    ? '✅ पुष्टि हुई: वास्तव में ऑर्डर से दूसरा सामान आया है'
                    : isWrongItemRejectedMatch
                      ? '⚠️ वही ऑर्डर किया हुआ सामान मिला'
                      : isFraudMismatchBlock
                        ? '❌ दूसरा सामान है (Mismatch)'
                        : '✅ सही सामान है (Match)';

                  return (
                    <>
                      {/* Side-by-side Original Product vs Live Camera Capture */}
                      <div className="p-3 rounded-2xl bg-slate-900 border border-slate-700 grid grid-cols-2 gap-2.5 items-center">
                        <div className="flex items-center gap-2 min-w-0">
                          {resolvedRefImage && (
                            <img
                              src={resolvedRefImage}
                              alt={itemTitle}
                              className="w-14 h-14 rounded-xl object-cover border border-slate-600 shrink-0 bg-white"
                              loading="lazy"
                              decoding="async"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold text-slate-400 uppercase">
                              जो ऑर्डर किया गया था
                            </p>
                            <p className="text-xs font-extrabold text-white leading-snug break-words">
                              {itemTitle}
                            </p>
                            <p className="text-[10px] text-slate-300 mt-0.5 truncate">
                              {oldVariantSummary || 'Original'}{' '}
                              {resolvedPrice > 0 ? `· ${formatINR(resolvedPrice)}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 min-w-0">
                          <img
                            src={step1Photo}
                            alt="Captured item"
                            className={`w-14 h-14 rounded-xl object-cover border-2 shrink-0 ${
                              isFraudMismatchBlock
                                ? 'border-red-500'
                                : isWrongItemRejectedMatch
                                  ? 'border-amber-400'
                                  : 'border-emerald-400'
                            }`}
                            loading="lazy"
                            decoding="async"
                          />
                          <div className="min-w-0">
                            <p className="text-[10px] font-bold text-slate-400 uppercase">
                              लाइव कैमरा प्रूफ
                            </p>
                            <p
                              className={`text-xs font-black leading-snug ${
                                isFraudMismatchBlock
                                  ? 'text-red-400'
                                  : isWrongItemRejectedMatch
                                    ? 'text-amber-300'
                                    : 'text-emerald-300'
                              }`}
                            >
                              {verdictHeadline}
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Structured Hindi Quality Check Report */}
                      <div
                        className={`p-4 rounded-2xl border-2 space-y-3 ${
                          isFraudMismatchBlock
                            ? 'bg-red-950/70 border-red-500'
                            : isWrongItemRejectedMatch
                              ? 'bg-amber-950/60 border-amber-500'
                              : 'bg-emerald-950/55 border-emerald-500'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span
                            className={`px-3 py-1 rounded-full text-xs font-black ${
                              isFraudMismatchBlock
                                ? 'bg-red-600 text-white'
                                : isWrongItemRejectedMatch
                                  ? 'bg-amber-400 text-slate-950'
                                  : 'bg-emerald-500 text-slate-950'
                            }`}
                          >
                            {verdictHeadline}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                speakField(
                                  `team-guard-replay-${Date.now()}`,
                                  buildAiGuardVerdictSpeech(aiResult),
                                  true
                                );
                              }}
                              className="px-2.5 py-1 rounded-full bg-white/15 hover:bg-white/25 text-[#FACC15] text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Volume2 className="w-3.5 h-3.5" />
                              <span>सुनें</span>
                            </button>
                            <span className="px-2.5 py-1 rounded-full bg-slate-900/90 text-[#FACC15] text-[11px] font-extrabold">
                              जाँच स्कोर: {aiResult.confidenceScore}%
                            </span>
                          </div>
                        </div>

                        {isWrongItemConfirmed && (
                          <div className="p-3.5 rounded-xl bg-emerald-900/60 border border-emerald-400/60 space-y-1.5">
                            <p className="text-xs sm:text-sm font-black text-emerald-100 leading-snug">
                              ✅ पुष्टि हुई: वास्तव में ऑर्डर से दूसरा सामान आया है। आपका रिटर्न/एक्सचेंज स्वीकार कर लिया गया है।
                            </p>
                            <p className="text-[11px] font-extrabold text-[#FACC15]">
                              🚚 पिकअप के समय ZivkoShop डिलीवरी पार्टनर भी सामान की जाँच करेगा।
                            </p>
                          </div>
                        )}

                        {isWrongItemRejectedMatch && (
                          <div className="p-3.5 rounded-xl bg-amber-900/50 border border-amber-400/60 space-y-2.5">
                            <p className="text-xs sm:text-sm font-black text-amber-100 leading-snug">
                              कैमरे में वही सामान दिख रहा है जो आपने ऑर्डर किया था। कृपया कारण बदलें या सही सामान दिखाएं।
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  stopCameraStreamRef.current();
                                  (onChangeReason || onClose)();
                                }}
                                className="min-h-[42px] px-3 rounded-xl bg-white text-slate-950 hover:bg-amber-50 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <ChevronLeft className="w-4 h-4" />
                                <span>कारण बदलें (Change Reason)</span>
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  handleRetakeForWrongItem();
                                }}
                                className="min-h-[42px] px-3 rounded-xl bg-[#FACC15] text-slate-950 hover:bg-yellow-300 font-extrabold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Camera className="w-4 h-4" />
                                <span>सही सामान दिखाएं (Retake)</span>
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-white/10">
                            <p className="text-[10px] font-bold text-slate-400">
                              सामान मैच:
                            </p>
                            <p
                              className={`text-xs sm:text-sm font-black mt-0.5 ${
                                isWrongItemConfirmed
                                  ? 'text-emerald-300'
                                  : isFraudMismatchBlock
                                    ? 'text-red-400'
                                    : isWrongItemRejectedMatch
                                      ? 'text-amber-300'
                                      : 'text-emerald-300'
                              }`}
                            >
                              {isWrongItemConfirmed
                                ? 'गलत सामान पुष्टि ✓'
                                : isFraudMismatchBlock
                                  ? 'दूसरा सामान ❌'
                                  : 'सही सामान ✅'}
                            </p>
                          </div>

                          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-white/10">
                            <p className="text-[10px] font-bold text-slate-400">
                              {reasonMode === 'size_change'
                                ? 'हालत व टैग जाँच:'
                                : isWrongItemReason
                                  ? 'पिकअप सत्यापन:'
                                  : 'खराबी / स्थिति जाँच:'}
                            </p>
                            <p
                              className={`text-xs sm:text-sm font-black mt-0.5 ${
                                isWrongItemConfirmed
                                  ? 'text-emerald-300'
                                  : reasonMode === 'size_change'
                                    ? aiResult.tagAndPackagingVisible &&
                                      !aiResult.hasDefectOrDamage
                                      ? 'text-emerald-300'
                                      : 'text-amber-300'
                                    : aiResult.hasDefectOrDamage
                                      ? 'text-amber-300'
                                      : 'text-emerald-300'
                              }`}
                            >
                              {isWrongItemConfirmed
                                ? 'पिकअप पर फिजिकल जाँच ✓'
                                : reasonMode === 'size_change'
                                  ? aiResult.tagAndPackagingVisible &&
                                    !aiResult.hasDefectOrDamage
                                    ? 'नया व टैग सुरक्षित ✅'
                                    : 'टैग/हालत जांचें ⚠️'
                                  : aiResult.hasDefectOrDamage
                                    ? 'हाँ (खराबी मिली)'
                                    : 'साफ़ व ठीक हालत'}
                            </p>
                          </div>

                          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-white/10">
                            <p className="text-[10px] font-bold text-slate-400">
                              टीम फैसला:
                            </p>
                            <p
                              className={`text-xs sm:text-sm font-black mt-0.5 ${
                                isWrongItemConfirmed ||
                                aiResult.aiVerdictOption === 'Return Approve'
                                  ? 'text-emerald-300'
                                  : aiResult.aiVerdictOption ===
                                        'Size-Color Exchange' ||
                                      aiResult.aiVerdictOption === 'Exchange Only'
                                    ? 'text-sky-300'
                                    : 'text-red-400'
                              }`}
                            >
                              {aiResult.aiVerdictOption}
                            </p>
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-slate-900/85 border border-white/10 space-y-1.5 text-xs">
                          <p className="font-extrabold text-slate-200">
                            📦 जो ऑर्डर किया गया था:{' '}
                            <span className="text-white font-semibold">
                              {orderedDisplayLine}
                            </span>
                          </p>
                          <p className="font-extrabold text-[#FACC15]">
                            👁️ जो कैमरे में दिख रहा है:{' '}
                            <span className="text-white font-semibold">
                              {aiResult.visibleItemObservedHindi ||
                                aiResult.damageObservedHindi}
                            </span>
                          </p>
                          <p
                            className={`font-extrabold ${
                              isFraudMismatchBlock
                                ? 'text-red-300'
                                : isWrongItemRejectedMatch
                                  ? 'text-amber-300'
                                  : 'text-emerald-300'
                            }`}
                          >
                            📌 नतीजा:{' '}
                            <span className="font-bold">
                              {isWrongItemConfirmed
                                ? 'पुष्टि हुई: वास्तव में ऑर्डर से दूसरा सामान आया है। आपका रिटर्न/एक्सचेंज स्वीकार कर लिया गया है।'
                                : isWrongItemRejectedMatch
                                  ? 'कैमरे में वही सामान दिख रहा है जो आपने ऑर्डर किया था। कृपया कारण बदलें या सही सामान दिखाएं।'
                                  : isFraudMismatchBlock
                                    ? 'यह हमारे स्टोर से भेजा गया सामान नहीं है।'
                                    : aiResult.reasonAlignmentHindi ||
                                      'यह हमारे स्टोर से भेजा गया सही सामान है।'}
                            </span>
                          </p>
                          {reasonMode !== 'size_change' &&
                            !isFraudMismatchBlock &&
                            !isWrongItemReason && (
                              <p className="font-semibold text-amber-200">
                                स्थिति विवरण: {aiResult.defectDetailsHindi}
                              </p>
                            )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-extrabold">
                          <div className="flex flex-wrap gap-2">
                            <span className="px-2.5 py-1 rounded-lg bg-slate-900/75 text-slate-200">
                              {aiResult.tagAndPackagingVisible
                                ? '✅ असली टैग / बॉक्स / लेबल दिखा'
                                : '⚠️ टैग / बॉक्स अस्पष्ट'}
                            </span>
                            <span className="px-2.5 py-1 rounded-lg bg-slate-900/75 text-slate-200">
                              {aiResult.conditionLabelHindi}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              stepLockedTo4Ref.current = true;
                              setStep(4);
                              void runGeminiInspection();
                            }}
                            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[#FACC15] border border-slate-700 inline-flex items-center gap-1 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>दोबारा जाँच करें</span>
                          </button>
                        </div>
                      </div>

                      {/* BLOCK WRONG OR FRAUDULENT RETURNS IMMEDIATELY (ONLY WHEN REASON != Wrong Item Received) */}
                      {isFraudMismatchBlock && (
                        <div
                          role="alert"
                          className="p-4 rounded-2xl bg-red-600 text-white border-2 border-red-300 shadow-lg space-y-3"
                        >
                          <p className="text-sm sm:text-base font-black leading-snug">
                            ❌ दूसरा सामान है (Mismatch) — एक्सचेंज / वापसी ब्लॉक!
                          </p>
                          <div className="text-xs text-red-50 font-semibold leading-relaxed space-y-1">
                            <p>
                              • <strong>जो ऑर्डर किया गया था:</strong> {orderedDisplayLine}
                            </p>
                            <p>
                              • <strong>जो कैमरे में दिख रहा है:</strong>{' '}
                              {aiResult.visibleItemObservedHindi ||
                                'यह ऑर्डर से अलग उत्पाद है।'}
                            </p>
                            <p>
                              • <strong>नतीजा:</strong> यह हमारे स्टोर से भेजा गया सामान नहीं है।
                            </p>
                          </div>
                          <p className="text-[11px] bg-red-900/50 border border-red-300/40 rounded-xl px-3 py-2 text-red-100 font-bold">
                            🚨 Seller व Admin को गलत सामान की सूचना भेज दी गई है। सही सामान की लाइव फ़ोटो लेने पर ही अनुरोध आगे बढ़ेगा।
                          </p>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleRetakeForWrongItem();
                            }}
                            className="w-full min-h-[46px] px-4 rounded-xl bg-white text-red-700 hover:bg-red-50 font-display font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <Camera className="w-4 h-4" />
                            <span>📸 सही सामान की लाइव फ़ोटो दोबारा लें</span>
                          </button>
                        </div>
                      )}

                      {/* SMART SIZE & COLOR EXCHANGE OPTION */}
                      {isExchangeEligible && (
                        <div className="p-4 rounded-2xl bg-slate-900 border-2 border-blue-400 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs sm:text-sm font-extrabold text-sky-300">
                              📏 नया साइज / रंग चुनें (Select New Size / Color)
                            </p>
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[10px] font-extrabold">
                              ✓ असली माल एक्सचेंज के लिए तैयार
                            </span>
                          </div>

                          <div className="space-y-1.5">
                            <p className="text-[11px] font-bold text-slate-300">
                              नया साइज चुनें:
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {sizeOptions.map((sz) => (
                                <button
                                  key={sz}
                                  type="button"
                                  onClick={() =>
                                    setSelectedNewSize((prev) =>
                                      prev === sz ? '' : sz
                                    )
                                  }
                                  className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-extrabold border-2 transition-all cursor-pointer ${
                                    selectedNewSize === sz
                                      ? 'bg-[#FACC15] border-yellow-200 text-slate-950 shadow-sm'
                                      : 'bg-slate-800 border-slate-600 text-slate-200 hover:border-sky-400'
                                  }`}
                                >
                                  {sz}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <p className="text-[11px] font-bold text-slate-300">
                              नया रंग चुनें (Color):
                            </p>
                            <div className="flex flex-wrap gap-2">
                              {colorOptions.map((col) => (
                                <button
                                  key={col}
                                  type="button"
                                  onClick={() =>
                                    setSelectedNewColor((prev) =>
                                      prev === col ? '' : col
                                    )
                                  }
                                  className={`min-h-[36px] px-3 py-1 rounded-xl text-xs font-extrabold border-2 transition-all cursor-pointer ${
                                    selectedNewColor === col
                                      ? 'bg-pink-500 border-pink-200 text-white shadow-sm'
                                      : 'bg-slate-800 border-slate-600 text-slate-200 hover:border-pink-400'
                                  }`}
                                >
                                  {col}
                                </button>
                              ))}
                            </div>
                          </div>

                          <input
                            type="text"
                            value={selectedNewSize}
                            onChange={(e) => setSelectedNewSize(e.target.value)}
                            placeholder="या अन्य साइज लिखें (e.g. L / UK 8 / Free Size)"
                            className="w-full h-10 px-3 rounded-xl bg-slate-950 border border-slate-700 text-xs font-bold text-white placeholder:text-slate-500 outline-none focus:border-[#FACC15]"
                          />

                          {/* Exchange Pickup & New Piece Delivery Summary */}
                          <div className="p-3 rounded-xl bg-blue-950/70 border border-blue-400/50 flex items-center gap-3">
                            {(resolvedRefImage || step1Photo) && (
                              <img
                                src={resolvedRefImage || step1Photo}
                                alt={itemTitle}
                                className="w-14 h-14 rounded-xl object-cover border border-blue-300 shrink-0 bg-white"
                                loading="lazy"
                                decoding="async"
                              />
                            )}
                            <div className="min-w-0 flex-1 space-y-1">
                              <p className="text-[10px] font-extrabold uppercase tracking-wide text-sky-300">
                                🔄 Exchange Pickup &amp; New Piece Delivery
                              </p>
                              <p className="text-xs font-extrabold text-white break-words leading-snug">
                                {itemTitle}
                              </p>
                              <p className="text-xs font-black text-[#FACC15]">
                                पुराना पीस ({oldVariantSummary || 'Original'}) ➔ नया पीस ({chosenSwapSummary || 'ऊपर साइज / रंग चुनें'})
                              </p>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Friendly Hinglish ZivkoShop Quality Team Chat */}
                      <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden">
                        <div className="px-4 py-2.5 bg-slate-800/80 border-b border-slate-700 flex items-center justify-between">
                          <span className="text-xs font-extrabold text-[#FACC15] flex items-center gap-1.5">
                            <MessageCircle className="w-4 h-4" />
                            <span>💬 ZivkoShop Quality Team से बात करें (Hindi / Hinglish)</span>
                          </span>
                        </div>

                        <div className="p-3 space-y-2.5 max-h-56 overflow-y-auto">
                          {chatLog.map((msg, idx) => (
                            <div
                              key={idx}
                              className={`flex ${
                                msg.role === 'customer'
                                  ? 'justify-end'
                                  : 'justify-start'
                              }`}
                            >
                              <div
                                className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs leading-relaxed ${
                                  msg.role === 'customer'
                                    ? 'bg-[#D81B60] text-white font-semibold'
                                    : 'bg-slate-800 text-slate-100 border border-slate-700'
                                }`}
                              >
                                <p>{msg.text}</p>
                              </div>
                            </div>
                          ))}
                          {chatBusy && (
                            <div className="flex justify-start">
                              <div className="rounded-2xl px-3 py-2 bg-slate-800 text-slate-300 text-xs inline-flex items-center gap-1.5">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                <span>ZivkoShop टीम लिख रही है...</span>
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Quick reply chips */}
                        <div className="px-3 pb-2 flex flex-wrap gap-1.5">
                          {quickChatReplies.map((chip) => (
                            <button
                              key={chip}
                              type="button"
                              disabled={chatBusy}
                              onClick={() => void handleSendChatMessage(chip)}
                              className="px-2.5 py-1 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-semibold text-teal-200 cursor-pointer"
                            >
                              {chip}
                            </button>
                          ))}
                        </div>

                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleSendChatMessage();
                          }}
                          className="p-2.5 border-t border-slate-800 flex items-center gap-2"
                        >
                          <input
                            type="text"
                            value={chatInput}
                            onChange={(e) => setChatInput(e.target.value)}
                            placeholder={
                              reasonMode === 'size_change'
                                ? 'ZivkoShop टीम से साइज़/एक्सचेंज के बारे में पूछें...'
                                : 'ZivkoShop टीम से कुछ पूछें या समस्या के बारे में बताएं...'
                            }
                            className="flex-1 h-10 px-3 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white placeholder:text-slate-500 outline-none focus:border-[#FACC15]"
                          />
                          <button
                            type="submit"
                            disabled={!chatInput.trim() || chatBusy}
                            className="h-10 px-3.5 rounded-xl bg-[#FACC15] hover:bg-yellow-300 disabled:opacity-40 text-slate-950 font-extrabold text-xs inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Send className="w-3.5 h-3.5" />
                            <span>भेजें</span>
                          </button>
                        </form>
                      </div>

                      {/* Final Submit Button (Blocked when Fraud Mismatch OR Wrong-Item Claim Matched Original Order) */}
                      {!isFraudMismatchBlock && !isWrongItemRejectedMatch && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            handleFinalSubmit();
                          }}
                          disabled={isExchangeEligible && !hasChosenSwapVariant}
                          className="w-full min-h-[52px] px-5 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:opacity-95 disabled:opacity-50 disabled:cursor-not-allowed text-white font-display font-extrabold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-xl cursor-pointer"
                        >
                          <CheckCircle2 className="w-5 h-5" />
                          <span>
                            {isWrongItemConfirmed
                              ? requestType === 'refund'
                                ? '✅ गलत सामान रिटर्न व रिफंड तुरंत सबमिट करें'
                                : '✅ गलत सामान एक्सचेंज तुरंत सबमिट करें'
                              : isExchangeEligible && !hasChosenSwapVariant
                                ? 'कृपया ऊपर नया साइज या रंग चुनें (Select Size / Color)'
                                : isExchangeEligible
                                  ? `✅ एक्सचेंज कन्फर्म करें (${oldVariantSummary || 'Old'} ➔ ${chosenSwapSummary})`
                                  : '✅ लाइव रिपोर्ट व वीडियो Admin / Seller को भेजें'}
                          </span>
                        </button>
                      )}
                    </>
                  );
                })()}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
