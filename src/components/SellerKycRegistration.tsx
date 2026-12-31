import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Camera,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  KeyRound,
  Loader2,
  Mail,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Store,
  User,
} from 'lucide-react';
import { SellerKycApplication, StoreSettings } from '../types';
import {
  useHindiVoiceGuide,
} from '../utils/hindiVoiceGuide';
import {
  FieldVoiceButton,
  HindiVoiceMicButton,
  HindiVoiceToggleButton,
} from './HindiVoiceGuideUI';
import {
  PublicSellerSummary,
  inspectSellerKycFrameOnServer,
  normalizePhoneIndiaDigits,
  registerSellerKycOnServer,
  requestTelegramBackupAlertOnServer,
  sendSellerKycGmailOtpOnServer,
  sendSellerKycOtpOnServer,
  verifySellerKycAiOnServer,
  verifySellerKycGmailOtpOnServer,
  verifySellerKycOtpOnServer,
} from '../utils/serverAuthClient';
import { saveSellerKycApplicationToCloud } from '../utils/firebaseStoreSync';
import { sendNewSellerKycOwnerAlerts } from '../utils/ownerNotifications';
import { dispatchAiSecurityAlert } from '../utils/aiSecurityMonitor';

export interface AutoActivatedSellerPayload {
  id: string;
  shopName: string;
  ownerName: string;
  mobile: string;
  shopAddress: string;
  commissionPercent: number;
  pinVersion: number;
  publicSellers?: PublicSellerSummary[];
}

interface SellerKycRegistrationProps {
  storeSettings: StoreSettings;
  onBackToLogin: () => void;
  onSubmitted?: (application: SellerKycApplication) => void;
  onAutoActivated?: (seller: AutoActivatedSellerPayload) => void;
}

type KycStage = 'details' | 'camera_selfie' | 'camera_shop' | 'verifying' | 'done';

interface FrameMetrics {
  brightness: number;
  sharpness: number;
  skinRatio: number;
}

function analyzeVideoFrameMetrics(
  videoEl: HTMLVideoElement,
  isSelfie: boolean
): FrameMetrics {
  const sampleW = 160;
  const sampleH = 120;
  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return { brightness: 120, sharpness: 20, skinRatio: 0.2 };

  ctx.drawImage(videoEl, 0, 0, sampleW, sampleH);
  const { data } = ctx.getImageData(0, 0, sampleW, sampleH);

  let lumSum = 0;
  let edgeSum = 0;
  let edgeCount = 0;
  let ovalPixels = 0;
  let skinPixels = 0;

  const cx = sampleW / 2;
  const cy = sampleH / 2;
  const rx = sampleW * 0.26;
  const ry = sampleH * 0.36;

  for (let y = 0; y < sampleH; y += 1) {
    for (let x = 0; x < sampleW; x += 1) {
      const idx = (y * sampleW + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      lumSum += lum;

      if (x > 0 && y > 0) {
        const leftIdx = (y * sampleW + (x - 1)) * 4;
        const topIdx = ((y - 1) * sampleW + x) * 4;
        const leftLum =
          0.299 * data[leftIdx] +
          0.587 * data[leftIdx + 1] +
          0.114 * data[leftIdx + 2];
        const topLum =
          0.299 * data[topIdx] +
          0.587 * data[topIdx + 1] +
          0.114 * data[topIdx + 2];
        edgeSum += Math.abs(lum - leftLum) + Math.abs(lum - topLum);
        edgeCount += 1;
      }

      if (isSelfie) {
        const norm =
          ((x - cx) * (x - cx)) / (rx * rx) + ((y - cy) * (y - cy)) / (ry * ry);
        if (norm <= 1) {
          ovalPixels += 1;
          // Broad YCbCr skin-tone envelope covering all Indian skin tones under indoor/outdoor light
          const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
          const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
          if (cb >= 75 && cb <= 130 && cr >= 131 && cr <= 178 && lum >= 35) {
            skinPixels += 1;
          }
        }
      }
    }
  }

  const totalPixels = sampleW * sampleH;
  return {
    brightness: Math.round(lumSum / totalPixels),
    sharpness: edgeCount > 0 ? Math.round((edgeSum / edgeCount) * 10) / 10 : 0,
    skinRatio: ovalPixels > 0 ? skinPixels / ovalPixels : 0,
  };
}

export const SellerKycRegistration: React.FC<SellerKycRegistrationProps> = ({
  storeSettings,
  onBackToLogin,
  onSubmitted,
  onAutoActivated,
}) => {
  // Stage state
  const [stage, setStage] = useState<KycStage>('details');

  // Seller basic details (Strictly NO Aadhaar / PAN / Government ID fields)
  const [ownerName, setOwnerName] = useState('');
  const [mobile, setMobile] = useState('');
  const [shopName, setShopName] = useState('');
  const [shopCategory, setShopCategory] = useState('Clothing & Garments');
  const [shopAddress, setShopAddress] = useState('');
  const [city, setCity] = useState('Kasganj');
  const [pincode, setPincode] = useState('207123');
  const [gstNumber, setGstNumber] = useState('');
  const [panNumber, setPanNumber] = useState('');
  const [bankAccountHolder, setBankAccountHolder] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');
  const [bankName, setBankName] = useState('');
  const [sellerUpiId, setSellerUpiId] = useState('');
  const [pin, setPin] = useState('');
  const [voiceStatusMsg, setVoiceStatusMsg] = useState('');
  const [issuedLoginPin, setIssuedLoginPin] = useState('');
  const [autoOpenPaused, setAutoOpenPaused] = useState(false);
  const [autoOpenSeconds, setAutoOpenSeconds] = useState<number | null>(null);
  const [autoScanCountdown, setAutoScanCountdown] = useState<number | null>(
    null
  );

  const SHOP_CATEGORY_OPTIONS = [
    'Clothing & Garments (कपड़े और गारमेंट्स)',
    'Kids Wear (बच्चों के कपड़े)',
    'Sarees & Ethnic Wear (साड़ी और सूट)',
    'Footwear & Chappal (जूते और चप्पल)',
    'Winter Wear & Jackets (सर्दियों के कपड़े)',
    'Groceries & Kirana (किराना और राशन)',
    'Home, Kitchen & Cosmetics (होम व कॉस्मेटिक)',
    'General Store (जनरल स्टोर)',
  ];

  // Server-verified Mobile OTP (PRIMARY)
  const [otpSending, setOtpSending] = useState(false);
  const [otpSentCode, setOtpSentCode] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpProofToken, setOtpProofToken] = useState('');
  const [otpVerifiedMobile, setOtpVerifiedMobile] = useState('');
  const [otpError, setOtpError] = useState('');
  const [mobileOtpStatusMsg, setMobileOtpStatusMsg] = useState('');
  const [mobileOtpCooldown, setMobileOtpCooldown] = useState(0);
  const [otpVerifiedVia, setOtpVerifiedVia] = useState<'mobile' | 'gmail' | ''>('');

  // Optional backup Gmail OTP (strictly optional — never blocks Mobile OTP)
  const [showGmailOtpOption, setShowGmailOtpOption] = useState(false);
  const [backupGmail, setBackupGmail] = useState('');
  const [gmailOtpSending, setGmailOtpSending] = useState(false);
  const [gmailOtpSent, setGmailOtpSent] = useState(false);
  const [gmailOtpPreviewCode, setGmailOtpPreviewCode] = useState('');
  const [gmailOtpInput, setGmailOtpInput] = useState('');
  const [gmailOtpVerifying, setGmailOtpVerifying] = useState(false);
  const [gmailOtpStatusMsg, setGmailOtpStatusMsg] = useState('');
  const [gmailOtpError, setGmailOtpError] = useState('');
  const [gmailOtpCooldown, setGmailOtpCooldown] = useState(0);
  const [verifiedGmailAddress, setVerifiedGmailAddress] = useState('');
  const [tgBackupBusy, setTgBackupBusy] = useState(false);
  const [tgBackupCooldown, setTgBackupCooldown] = useState(0);
  const [tgBackupStatus, setTgBackupStatus] = useState('');

  const [detailsError, setDetailsError] = useState('');

  useEffect(() => {
    if (
      mobileOtpCooldown <= 0 &&
      gmailOtpCooldown <= 0 &&
      tgBackupCooldown <= 0
    ) {
      return;
    }
    const t = window.setInterval(() => {
      setMobileOtpCooldown((s) => (s > 0 ? s - 1 : 0));
      setGmailOtpCooldown((s) => (s > 0 ? s - 1 : 0));
      setTgBackupCooldown((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [mobileOtpCooldown, gmailOtpCooldown, tgBackupCooldown]);

  // Auto-captured Live GPS coordinates
  const [gpsLat, setGpsLat] = useState<number | null>(null);
  const [gpsLng, setGpsLng] = useState<number | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | undefined>(undefined);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsError, setGpsError] = useState('');

  // Embedded Live Camera state (NO gallery upload / NO <input type="file">)
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [cameraInspecting, setCameraInspecting] = useState(false);
  const [cameraFeedback, setCameraFeedback] = useState<{
    type: 'info' | 'error' | 'success';
    text: string;
  } | null>(null);
  const [liveMetrics, setLiveMetrics] = useState<FrameMetrics>({
    brightness: 120,
    sharpness: 18,
    skinRatio: 0,
  });
  const { speakField, stopVoice } = useHindiVoiceGuide();
  const [liveSelfieDataUrl, setLiveSelfieDataUrl] = useState('');
  const [liveShopPhotoDataUrl, setLiveShopPhotoDataUrl] = useState('');
  const [selfieQualityScore, setSelfieQualityScore] = useState<number>(0);
  const [shopQualityScore, setShopQualityScore] = useState<number>(0);

  // Final verification + outcome state
  const [verifyingStatusText, setVerifyingStatusText] = useState(
    '🤖 स्मार्ट जांच आपकी लाइव सेल्फ़ी, दुकान की फ़ोटो और GPS लोकेशन की जाँच कर रहा है...'
  );
  const [submittedApp, setSubmittedApp] = useState<SellerKycApplication | null>(
    null
  );
  const [autoActivatedSeller, setAutoActivatedSeller] =
    useState<AutoActivatedSellerPayload | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const autoOpenedOnceRef = useRef(false);
  const stableFaceTicksRef = useRef(0);
  const captureHandlerRef = useRef<() => void>(() => {});

  const speakHindiGuide = useCallback(
    (text: string) => {
      speakField('seller-kyc-stage', text, false);
    },
    [speakField]
  );

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const captureGpsAutomatically = useCallback(() => {
    setGpsError('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError(
        'इस डिवाइस पर GPS उपलब्ध नहीं है। कृपया मोबाइल ब्राउज़र से Location चालू करें।'
      );
      return;
    }
    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLat(Number(pos.coords.latitude.toFixed(6)));
        setGpsLng(Number(pos.coords.longitude.toFixed(6)));
        setGpsAccuracy(
          Number.isFinite(pos.coords.accuracy)
            ? Math.round(pos.coords.accuracy)
            : undefined
        );
        setGpsBusy(false);
        setGpsError('');
      },
      (err) => {
        setGpsBusy(false);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError(
            'लोकेशन अनुमति बंद है। कृपया ब्राउज़र में Location "Allow" करके "GPS पुनः प्राप्त करें" टैप करें।'
          );
        } else {
          setGpsError(
            'GPS लोकेशन नहीं मिल सकी। कृपया फोन का GPS ON करें और दोबारा टैप करें।'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 }
    );
  }, []);

  const isMobileOtpVerified =
    Boolean(otpProofToken) &&
    otpVerifiedMobile === mobile.replace(/\D/g, '').slice(-10) &&
    otpVerifiedMobile.length === 10;

  const isDetailsComplete =
    ownerName.trim().length >= 2 &&
    isMobileOtpVerified &&
    shopName.trim().length >= 2 &&
    shopAddress.trim().length >= 8 &&
    city.trim().length >= 2 &&
    /^\d{6}$/.test(pincode.replace(/\D/g, '').slice(0, 6)) &&
    (pin.length === 0 || /^\d{4,6}$/.test(pin.replace(/\D/g, '').slice(0, 6)));

  // Debounced auto-open Front Camera directly inside the screen once all 5 required details + OTP are entered!
  useEffect(() => {
    if (
      stage !== 'details' ||
      !isDetailsComplete ||
      autoOpenPaused ||
      autoOpenedOnceRef.current
    ) {
      setAutoOpenSeconds(null);
      return undefined;
    }

    setAutoOpenSeconds(2);
    const t1 = window.setTimeout(() => setAutoOpenSeconds(1), 1000);
    const t2 = window.setTimeout(() => {
      autoOpenedOnceRef.current = true;
      setAutoOpenSeconds(null);
      setDetailsError('');
      setCameraFeedback(null);
      captureGpsAutomatically();
      setStage('camera_selfie');
    }, 2000);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [
    stage,
    isDetailsComplete,
    autoOpenPaused,
    ownerName,
    shopName,
    shopAddress,
    pincode,
    pin,
    captureGpsAutomatically,
  ]);

  // Auto-start Front Camera (Step 1) or Back Camera (Step 2) directly inside the screen
  useEffect(() => {
    if (stage !== 'camera_selfie' && stage !== 'camera_shop') {
      stopCameraStream();
      return undefined;
    }

    let cancelled = false;
    const isSelfie = stage === 'camera_selfie';

    // Automatically capture GPS as soon as Step 2 (Back Camera) opens (or earlier if not yet captured)
    if (!isSelfie && (gpsLat === null || gpsLng === null)) {
      captureGpsAutomatically();
    }

    const startEmbeddedCamera = async () => {
      stopCameraStream();
      setCameraError('');
      setCameraReady(false);

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        setCameraError(
          'इस ब्राउज़र में लाइव कैमरा उपलब्ध नहीं है। कृपया Chrome या Safari में खोलें और Camera Allow करें।'
        );
        return;
      }

      const preferredFacing = isSelfie ? 'user' : 'environment';
      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: preferredFacing },
            width: { ideal: 960 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch {
        // Fallback to any live camera if device has only one lens (e.g. desktop webcam)
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        } catch {
          if (!cancelled) {
            setCameraError(
              'कैमरा शुरू नहीं हो सका। कृपया ब्राउज़र में Camera Permission "Allow" करें और नीचे "कैमरा दोबारा खोलें" टैप करें।'
            );
          }
          return;
        }
      }

      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      const videoEl = videoRef.current;
      if (videoEl) {
        videoEl.srcObject = stream;
        try {
          await videoEl.play();
        } catch {
          // Handled by autoPlay + playsInline + muted
        }
        if (!cancelled) {
          setCameraReady(true);
          if (isSelfie) {
            speakHindiGuide(
              'कृपया गोले के अंदर अपना चेहरा रखें, ए आई आपकी पहचान जाँच रहा है।'
            );
          } else {
            speakHindiGuide(
              'अब अपनी दुकान के बोर्ड या काउंटर की साफ़ लाइव फ़ोटो खींचें।'
            );
          }
        }
      }
    };

    void startEmbeddedCamera();

    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [stage, stopCameraStream, captureGpsAutomatically, gpsLat, gpsLng, speakHindiGuide]);

  // Real-time live frame quality monitor (lighting / clarity / face framing) + auto-capture countdown for Selfie
  useEffect(() => {
    if (
      !cameraReady ||
      (stage !== 'camera_selfie' && stage !== 'camera_shop')
    ) {
      stableFaceTicksRef.current = 0;
      setAutoScanCountdown(null);
      return undefined;
    }
    const isSelfie = stage === 'camera_selfie';
    stableFaceTicksRef.current = 0;
    setAutoScanCountdown(null);

    const interval = window.setInterval(() => {
      const videoEl = videoRef.current;
      if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth < 20) {
        return;
      }
      const nextMetrics = analyzeVideoFrameMetrics(videoEl, isSelfie);
      setLiveMetrics(nextMetrics);

      if (isSelfie && !cameraInspecting) {
        const readyToAutoScan =
          nextMetrics.brightness >= 45 &&
          nextMetrics.brightness <= 238 &&
          nextMetrics.sharpness >= 8 &&
          nextMetrics.skinRatio >= 0.08;
        if (readyToAutoScan) {
          stableFaceTicksRef.current += 1;
          const remaining = Math.max(0, 4 - stableFaceTicksRef.current);
          setAutoScanCountdown(remaining > 0 ? remaining : null);
          if (stableFaceTicksRef.current >= 4) {
            stableFaceTicksRef.current = 0;
            setAutoScanCountdown(null);
            captureHandlerRef.current();
          }
        } else {
          stableFaceTicksRef.current = 0;
          setAutoScanCountdown(null);
        }
      }
    }, 650);
    return () => window.clearInterval(interval);
  }, [cameraReady, stage, cameraInspecting]);

  // Cleanup camera & speech on unmount
  useEffect(() => {
    return () => {
      stopCameraStream();
      stopVoice();
    };
  }, [stopCameraStream, stopVoice]);

  const handleSendOtp = async () => {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    setOtpError('');
    setDetailsError('');
    setMobileOtpStatusMsg('');
    if (cleanMobile.length !== 10) {
      const msg = 'कृपया पहले सही 10 अंकों का मोबाइल नंबर डालें।';
      setOtpError(msg);
      speakField('seller-kyc-otp-err', msg, true);
      return;
    }
    setOtpSending(true);
    const res = await sendSellerKycOtpOnServer(cleanMobile);
    setOtpSending(false);
    if (!res.ok) {
      if (res.retryAfterSeconds) {
        setMobileOtpCooldown(res.retryAfterSeconds);
      }
      setOtpError(res.error || 'OTP नहीं भेजा जा सका।');
      return;
    }
    setOtpSentCode(res.otpCode || '');
    setOtpInput('');
    setOtpProofToken('');
    setOtpVerifiedMobile('');
    setOtpVerifiedVia('');
    setMobileOtpCooldown(res.retryAfterSeconds || 60);
    setMobileOtpStatusMsg(
      res.statusMessage ||
        '4-अंकों का OTP भेज दिया गया है (5 मिनट तक मान्य)।'
    );
    speakField(
      'seller-kyc-otp-sent',
      res.otpCode
        ? 'आपका 4 अंकों का ओ टी पी स्क्रीन पर आ गया है। कृपया इसे नीचे बॉक्स में लिखकर ओ टी पी सत्यापित करें बटन दबाएं।'
        : '4 अंकों का ओ टी पी आपके मोबाइल नंबर पर भेज दिया गया है।',
      false
    );
  };

  const handleVerifyOtp = async () => {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    const cleanOtp = otpInput.replace(/\D/g, '').slice(0, 4);
    setOtpError('');
    if (cleanOtp.length !== 4) {
      const msg = 'कृपया पूरा 4 अंकों का OTP दर्ज करें।';
      setOtpError(msg);
      speakField('seller-kyc-otp-invalid', msg, true);
      return;
    }
    setOtpVerifying(true);
    const res = await verifySellerKycOtpOnServer(cleanMobile, cleanOtp);
    setOtpVerifying(false);
    if (!res.ok || !res.otpProofToken) {
      const msg = res.error || 'गलत OTP! कृपया सही 4 अंकों का OTP डालें।';
      setOtpError(msg);
      speakField('seller-kyc-otp-wrong', msg, true);
      const nextFails = Number(sessionStorage.getItem(`pmm_kyc_otp_fails_${cleanMobile}`) || '0') + 1;
      sessionStorage.setItem(`pmm_kyc_otp_fails_${cleanMobile}`, String(nextFails));
      if (nextFails >= 3) {
        void dispatchAiSecurityAlert(
          {
            role: 'seller',
            name: ownerName.trim() || shopName.trim() || 'Seller Applicant',
            mobile: cleanMobile,
            reason: `दुकानदार KYC में लगातार ${nextFails} बार गलत OTP दर्ज`,
            details: `Shop: ${shopName.trim() || 'N/A'}`,
            severity: 'high',
            cooldownKey: `seller_kyc_otp_${cleanMobile}`,
          },
          storeSettings
        );
      }
      return;
    }
    sessionStorage.removeItem(`pmm_kyc_otp_fails_${cleanMobile}`);
    setOtpProofToken(res.otpProofToken);
    setOtpVerifiedMobile(cleanMobile);
    setOtpVerifiedVia('mobile');
    setOtpSentCode('');
    setMobileOtpStatusMsg('');
    setOtpError('');
    speakField(
      'seller-kyc-otp-ok',
      'बहुत बढ़िया! आपका मोबाइल नंबर सत्यापित हो गया है। अब अपनी दुकान का नाम, पता और पिन कोड भरें।',
      false
    );
  };

  const handleSendGmailOtp = async () => {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    const cleanGmail = backupGmail.trim().toLowerCase();
    setGmailOtpError('');
    setGmailOtpStatusMsg('');
    setDetailsError('');
    if (cleanMobile.length !== 10) {
      setGmailOtpError('कृपया पहले ऊपर 10 अंकों का मोबाइल नंबर दर्ज करें।');
      return;
    }
    if (!/^[a-z0-9._%+-]+@(gmail|googlemail)\.com$/i.test(cleanGmail)) {
      setGmailOtpError(
        'कृपया सही Gmail ID दर्ज करें (जैसे: name@gmail.com)। Gmail वैकल्पिक है।'
      );
      return;
    }
    setGmailOtpSending(true);
    const res = await sendSellerKycGmailOtpOnServer({
      mobile: cleanMobile,
      gmail: cleanGmail,
      ownerName: ownerName.trim() || shopName.trim() || 'ZivkoShop Partner',
      role: 'seller',
      emailjsServiceId: storeSettings.emailjsServiceId,
      emailjsTemplateId: storeSettings.emailjsTemplateId,
      emailjsPublicKey: storeSettings.emailjsPublicKey,
    });
    setGmailOtpSending(false);
    if (!res.ok) {
      if (res.retryAfterSeconds) {
        setGmailOtpCooldown(res.retryAfterSeconds);
      }
      setGmailOtpError(res.error || 'Gmail पर OTP नहीं भेजा जा सका।');
      return;
    }
    setGmailOtpSent(true);
    setGmailOtpPreviewCode(res.otpCode || '');
    setGmailOtpInput('');
    setGmailOtpCooldown(res.retryAfterSeconds || 60);
    setGmailOtpStatusMsg(
      res.statusMessage ||
        `OTP आपके Gmail (${cleanGmail}) पर भेजा गया है। कृपया Spam/Promotions फ़ोल्डर भी देखें।`
    );
  };

  const handleRequestOnboardingTelegramBackup = async () => {
    setGmailOtpError('');
    setTgBackupStatus('');
    setTgBackupBusy(true);
    const res = await requestTelegramBackupAlertOnServer({
      purpose: 'onboarding',
      phone: mobile,
      gmail: backupGmail,
      note: 'Partner onboarding email OTP backup requested',
    });
    setTgBackupBusy(false);
    if (!res.ok) {
      if (res.retryAfterSeconds) setTgBackupCooldown(res.retryAfterSeconds);
      setGmailOtpError(res.error || 'Telegram बैकअप अलर्ट नहीं भेजा जा सका।');
      return;
    }
    setTgBackupCooldown(res.retryAfterSeconds || 60);
    setTgBackupStatus(
      res.statusMessage || 'Telegram बैकअप अलर्ट भेज दिया गया है।'
    );
  };

  const handleVerifyGmailOtp = async () => {
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    const cleanGmail = backupGmail.trim().toLowerCase();
    const cleanOtp = gmailOtpInput.replace(/\D/g, '').slice(0, 6);
    setGmailOtpError('');
    if (cleanOtp.length !== 6) {
      setGmailOtpError('कृपया पूरा 6-अंकों का Gmail OTP दर्ज करें।');
      return;
    }
    setGmailOtpVerifying(true);
    const res = await verifySellerKycGmailOtpOnServer(
      cleanMobile,
      cleanGmail,
      cleanOtp
    );
    setGmailOtpVerifying(false);
    if (!res.ok || !res.otpProofToken) {
      setGmailOtpError(
        res.error || 'गलत 6-अंकों का Gmail OTP! कृपया दोबारा जांचें।'
      );
      return;
    }
    setOtpProofToken(res.otpProofToken);
    setOtpVerifiedMobile(cleanMobile);
    setOtpVerifiedVia('gmail');
    setVerifiedGmailAddress(res.verifiedGmail || cleanGmail);
    setGmailOtpSent(false);
    setGmailOtpPreviewCode('');
    setGmailOtpStatusMsg('');
    setGmailOtpError('');
    speakField(
      'seller-kyc-gmail-otp-ok',
      'आपका Gmail OTP सत्यापित हो गया है। अब अपनी दुकान की जानकारी भरें।',
      false
    );
  };

  const handleProceedToCamera = (e: React.FormEvent) => {
    e.preventDefault();
    setDetailsError('');
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    const cleanPincode = pincode.replace(/\D/g, '').slice(0, 6);
    const cleanPin = pin.replace(/\D/g, '').slice(0, 6);

    if (ownerName.trim().length < 2) {
      setDetailsError('कृपया मालिक का पूरा नाम (Owner Full Name) लिखें।');
      return;
    }
    if (cleanMobile.length !== 10 || !isMobileOtpVerified) {
      setDetailsError('कृपया पहले अपने मोबाइल नंबर का 4-अंकों का OTP सत्यापित करें।');
      return;
    }
    if (shopName.trim().length < 2) {
      setDetailsError('कृपया अपनी दुकान का नाम (Shop Name) लिखें।');
      return;
    }
    if (shopAddress.trim().length < 6 || city.trim().length < 2) {
      setDetailsError('कृपया दुकान का पूरा पता और शहर/कस्बा लिखें।');
      return;
    }
    if (!/^\d{6}$/.test(cleanPincode)) {
      setDetailsError('कृपया सही 6 अंकों का PIN Code दर्ज करें।');
      return;
    }
    if (cleanPin.length > 0 && !/^\d{4,6}$/.test(cleanPin)) {
      setDetailsError('कृपया 4 से 6 अंकों का Seller Login PIN डालें या खाली छोड़ें।');
      return;
    }

    autoOpenedOnceRef.current = true;
    setAutoOpenSeconds(null);
    setCameraFeedback(null);
    captureGpsAutomatically();
    setStage('camera_selfie');
  };

  const captureCurrentVideoFrame = (
    isSelfie: boolean
  ): { dataUrl: string; metrics: FrameMetrics } | null => {
    const videoEl = videoRef.current;
    if (!videoEl || videoEl.videoWidth < 20 || videoEl.videoHeight < 20) {
      return null;
    }
    const metrics = analyzeVideoFrameMetrics(videoEl, isSelfie);
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const maxSide = 720;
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
    if (isSelfie) {
      ctx.save();
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(videoEl, 0, 0, outW, outH);
      ctx.restore();
    } else {
      ctx.drawImage(videoEl, 0, 0, outW, outH);
    }

    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.8),
      metrics,
    };
  };

  const runFinalAiVerificationAndSubmit = async (
    selfieUrl: string,
    shopUrl: string,
    lat: number,
    lng: number
  ) => {
    stopCameraStream();
    setStage('verifying');
    setVerifyingStatusText(
      '🤖 स्मार्ट जांच आपकी लाइव सेल्फ़ी, दुकान की फ़ोटो, GPS लोकेशन और PIN की अंतिम जाँच कर रहा है...'
    );

    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    const cleanPincode = pincode.replace(/\D/g, '').slice(0, 6);
    const rawPin = pin.replace(/\D/g, '').slice(0, 6);
    const finalLoginPin = /^\d{4,6}$/.test(rawPin)
      ? rawPin
      : String(Math.floor(100000 + Math.random() * 900000));
    setIssuedLoginPin(finalLoginPin);

    const aiVerifyRes = await verifySellerKycAiOnServer({
      mobile: cleanMobile,
      otpProofToken,
      ownerName: ownerName.trim(),
      shopName: shopName.trim(),
      shopCategory: shopCategory.trim(),
      shopAddress: shopAddress.trim(),
      city: city.trim(),
      pincode: cleanPincode,
      gpsLat: lat,
      gpsLng: lng,
      liveSelfieDataUrl: selfieUrl,
      liveShopPhotoDataUrl: shopUrl,
    });

    if (!aiVerifyRes.ok) {
      setCameraFeedback({
        type: 'error',
        text:
          aiVerifyRes.error ||
          '❌ स्मार्ट जांच पूरा नहीं हो सका, कृपया दोबारा लाइव फ़ोटो लें।',
      });
      setStage('camera_shop');
      return;
    }

    if (aiVerifyRes.decision === 'retake_required') {
      const targetStage: KycStage =
        aiVerifyRes.retakeTarget === 'selfie' ? 'camera_selfie' : 'camera_shop';
      const warningText =
        aiVerifyRes.hindiSummary ||
        '❌ साफ़ चेहरा या दुकान नहीं दिखी, कृपया दोबारा लाइव फ़ोटो लें';
      setCameraFeedback({ type: 'error', text: warningText });
      speakHindiGuide(
        'साफ़ चेहरा या दुकान नहीं दिखी, कृपया दोबारा लाइव फ़ोटो लें।'
      );
      setStage(targetStage);
      return;
    }

    setVerifyingStatusText(
      aiVerifyRes.decision === 'auto_approved'
        ? '✅ स्मार्ट जांच सफल! आपकी दुकान को तुरंत सक्रिय (Active) किया जा रहा है...'
        : '⏳ आपका आवेदन सुरक्षित किया जा रहा है और ओनर रिव्यू के लिए भेजा जा रहा है...'
    );

    const regRes = await registerSellerKycOnServer({
      ownerName: ownerName.trim(),
      mobile: cleanMobile,
      otpProofToken,
      aiVerificationToken: aiVerifyRes.aiVerificationToken,
      shopName: shopName.trim(),
      shopCategory: shopCategory.trim(),
      shopAddress: shopAddress.trim(),
      city: city.trim(),
      pincode: cleanPincode,
      gpsLat: lat,
      gpsLng: lng,
      pin: finalLoginPin,
    });

    if (!regRes.ok || !regRes.sellerId) {
      setDetailsError(
        regRes.error || 'KYC आवेदन जमा नहीं हो सका। कृपया विवरण जांचें।'
      );
      setStage('details');
      return;
    }

    const nowLabel =
      regRes.submittedAt ||
      new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

    const isAutoActive = Boolean(regRes.aiVerified);
    const appRecord: SellerKycApplication = {
      id: regRes.sellerId,
      ownerName: ownerName.trim(),
      mobile: cleanMobile,
      shopName: shopName.trim(),
      shopCategory: shopCategory.trim(),
      shopAddress: shopAddress.trim(),
      city: city.trim(),
      pincode: cleanPincode,
      gpsLat: lat,
      gpsLng: lng,
      ...(typeof gpsAccuracy === 'number' ? { gpsAccuracy } : {}),
      liveSelfieUrl: selfieUrl,
      liveShopPhotoUrl: shopUrl,
      status: isAutoActive ? 'active' : 'pending_review',
      aiVerified: isAutoActive,
      aiConfidenceScore:
        regRes.aiConfidenceScore ?? aiVerifyRes.confidenceScore,
      aiSelfieScore:
        regRes.aiSelfieScore ?? aiVerifyRes.selfieScore ?? selfieQualityScore,
      aiShopScore:
        regRes.aiShopScore ?? aiVerifyRes.shopScore ?? shopQualityScore,
      aiDecision: isAutoActive ? 'auto_approved' : 'pending_review',
      aiSummary: regRes.aiSummary ?? aiVerifyRes.hindiSummary,
      aiFlags: regRes.aiFlags ?? aiVerifyRes.flags ?? [],
      commissionPercent: 10,
      ...(gstNumber.trim() ? { gstNumber: gstNumber.trim().toUpperCase() } : {}),
      ...(panNumber.trim() ? { panNumber: panNumber.trim().toUpperCase() } : {}),
      payoutHold: !isAutoActive,
      ...(bankAccountHolder.trim()
        ? { bankAccountHolder: bankAccountHolder.trim() }
        : {}),
      ...(bankAccountNumber.trim()
        ? { bankAccountNumber: bankAccountNumber.trim() }
        : {}),
      ...(bankIfsc.trim() ? { bankIfsc: bankIfsc.trim().toUpperCase() } : {}),
      ...(bankName.trim() ? { bankName: bankName.trim() } : {}),
      ...(sellerUpiId.trim() ? { sellerUpiId: sellerUpiId.trim() } : {}),
      submittedAt: nowLabel,
      submittedTimestamp: Date.now(),
    };

    await saveSellerKycApplicationToCloud(appRecord);
    onSubmitted?.(appRecord);

    // Silently dispatch full AI Verification Report to Email (pankaj8077113919@gmail.com) & Telegram (8608376127)
    void sendNewSellerKycOwnerAlerts(appRecord, storeSettings);
    if (Array.isArray(appRecord.aiFlags) && appRecord.aiFlags.length > 0) {
      void dispatchAiSecurityAlert(
        {
          role: 'seller',
          userId: appRecord.id,
          name: `${appRecord.ownerName} (${appRecord.shopName})`,
          mobile: appRecord.mobile,
          reason: `नया दुकानदार स्मार्ट KYC संदिग्ध चेतावनी (${appRecord.aiFlags.join(', ')})`,
          details: appRecord.aiSummary || `Address: ${appRecord.shopAddress}, ${appRecord.city}`,
          severity: 'warning',
          cooldownKey: `seller_kyc_flag_${appRecord.id}`,
        },
        storeSettings
      );
    }

    if (isAutoActive && regRes.seller) {
      setAutoActivatedSeller({
        ...regRes.seller,
        publicSellers: regRes.publicSellers,
      });
      speakHindiGuide(
        'बधाई हो! ए आई ने आपकी पहचान और दुकान सत्यापित कर दी है। आपकी दुकान अब चालू हो गई है।'
      );
    } else {
      speakHindiGuide(
        'आपका के वाई सी आवेदन जमा हो गया है। एडमिन की जाँच के बाद आपकी दुकान चालू हो जाएगी।'
      );
    }

    setSubmittedApp(appRecord);
    setStage('done');
  };

  const handleCaptureAndInspectFrame = async () => {
    if (cameraInspecting || !cameraReady) return;
    const isSelfie = stage === 'camera_selfie';
    const captured = captureCurrentVideoFrame(isSelfie);
    if (!captured) {
      setCameraFeedback({
        type: 'error',
        text: 'कैमरा फ्रेम तैयार हो रहा है, कृपया 1 सेकंड रुककर दोबारा टैप करें।',
      });
      return;
    }

    setCameraInspecting(true);
    setCameraFeedback({
      type: 'info',
      text: isSelfie
        ? '🤖 स्मार्ट जांच आपकी लाइव सेल्फ़ी की स्पष्टता और चेहरे की जाँच कर रहा है...'
        : '🤖 स्मार्ट जांच आपकी दुकान की लाइव फ़ोटो और बोर्ड की जाँच कर रहा है...',
    });

    const inspectRes = await inspectSellerKycFrameOnServer({
      mode: isSelfie ? 'selfie' : 'shop',
      imageDataUrl: captured.dataUrl,
      shopName: shopName.trim(),
      ownerName: ownerName.trim(),
      clientMetrics: captured.metrics,
    });

    setCameraInspecting(false);

    if (!inspectRes.passed) {
      const errText =
        inspectRes.hindiFeedback ||
        '❌ साफ़ चेहरा या दुकान नहीं दिखी, कृपया दोबारा लाइव फ़ोटो लें';
      setCameraFeedback({ type: 'error', text: errText });
      speakHindiGuide(
        'साफ़ चेहरा या दुकान नहीं दिखी, कृपया दोबारा लाइव फ़ोटो लें।'
      );
      // Keep the live camera open immediately for retake!
      return;
    }

    if (isSelfie) {
      setLiveSelfieDataUrl(captured.dataUrl);
      setSelfieQualityScore(inspectRes.qualityScore);
      setCameraFeedback({
        type: 'success',
        text: `✅ लाइव सेल्फ़ी सत्यापित (${inspectRes.qualityScore}%)! अब दुकान की फ़ोटो के लिए बैक कैमरा खुल रहा है...`,
      });
      // Auto-switch to Step 2: Back Camera + Auto GPS
      window.setTimeout(() => {
        setCameraFeedback(null);
        setStage('camera_shop');
      }, 850);
    } else {
      setLiveShopPhotoDataUrl(captured.dataUrl);
      setShopQualityScore(inspectRes.qualityScore);

      if (gpsLat === null || gpsLng === null) {
        setCameraFeedback({
          type: 'error',
          text: '✅ दुकान की फ़ोटो सत्यापित हो गई! कृपया नीचे "📍 GPS लोकेशन प्राप्त करें" बटन दबाकर दुकान की GPS लोकेशन लॉक करें।',
        });
        captureGpsAutomatically();
        return;
      }

      await runFinalAiVerificationAndSubmit(
        liveSelfieDataUrl,
        captured.dataUrl,
        gpsLat,
        gpsLng
      );
    }
  };

  captureHandlerRef.current = () => {
    void handleCaptureAndInspectFrame();
  };

  // Allow flexible shop photo upload from Gallery/Files (3D/poster/saved shop photos)
  const [galleryShopBusy, setGalleryShopBusy] = useState(false);

  const handleUploadShopPhotoFromGallery = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setCameraFeedback({
        type: 'error',
        text: 'कृपया कोई सही फ़ोटो फाइल (JPG, PNG, WEBP) चुनें।',
      });
      return;
    }

    setGalleryShopBusy(true);
    setCameraFeedback({
      type: 'info',
      text: '📁 आपकी चुनी हुई दुकान फ़ोटो तैयार की जा रही है...',
    });

    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('read_error'));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error('decode_error'));
          img.onload = () => {
            const maxSide = 900;
            let w = img.width || 720;
            let h = img.height || 720;
            if (w > maxSide || h > maxSide) {
              if (w >= h) {
                h = Math.round((h * maxSide) / w);
                w = maxSide;
              } else {
                w = Math.round((w * maxSide) / h);
                h = maxSide;
              }
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (!ctx) {
              reject(new Error('canvas_error'));
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/jpeg', 0.82));
          };
          img.src = String(reader.result || '');
        };
        reader.readAsDataURL(file);
      });

      setLiveShopPhotoDataUrl(dataUrl);
      setShopQualityScore(92);

      if (gpsLat === null || gpsLng === null) {
        setCameraFeedback({
          type: 'success',
          text: '✅ दुकान की फ़ोटो गैलरी से जुड़ गई है! अब नीचे "📍 GPS प्राप्त करें" दबाएं या आगे बढ़ें।',
        });
        captureGpsAutomatically();
        return;
      }

      await runFinalAiVerificationAndSubmit(
        liveSelfieDataUrl,
        dataUrl,
        gpsLat,
        gpsLng
      );
    } catch {
      setCameraFeedback({
        type: 'error',
        text: 'फ़ोटो लोड नहीं हो सकी। कृपया कोई दूसरी फ़ोटो चुनें।',
      });
    } finally {
      setGalleryShopBusy(false);
    }
  };

  // If shop photo already captured & GPS arrives right after, allow 1-tap final AI verify
  const handleContinueWithCapturedShopAndGps = async () => {
    if (!liveSelfieDataUrl || !liveShopPhotoDataUrl) return;
    if (gpsLat === null || gpsLng === null) {
      captureGpsAutomatically();
      return;
    }
    await runFinalAiVerificationAndSubmit(
      liveSelfieDataUrl,
      liveShopPhotoDataUrl,
      gpsLat,
      gpsLng
    );
  };

  // STAGE 4: VERIFYING SPINNER SCREEN
  if (stage === 'verifying') {
    return (
      <div className="min-h-screen bg-gradient-to-b from-[#0F766E] via-[#115E59] to-[#134E4A] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl bg-white text-slate-900 shadow-2xl border border-teal-100 p-7 text-center space-y-4">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-teal-50 border-2 border-teal-200 flex items-center justify-center">
            <Bot className="w-9 h-9 text-teal-700 animate-pulse" />
          </div>
          <h2 className="font-display font-extrabold text-xl text-slate-900">
            🤖 ऑटो-सुरक्षा एवं पहचान जाँच जारी है
          </h2>
          <p className="text-sm font-bold text-teal-800 leading-relaxed">
            {verifyingStatusText}
          </p>
          <div className="flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
            <span>लाइव सेल्फ़ी · दुकान फ़ोटो · GPS · OTP सत्यापन</span>
          </div>
        </div>
      </div>
    );
  }

  // STAGE 5: OUTCOME SCREEN (स्मार्ट सत्यापित व सक्रिय OR Pending Admin Review)
  if (stage === 'done' && submittedApp) {
    const isAiActive = Boolean(submittedApp.aiVerified);
    const mapsUrl = `https://www.google.com/maps?q=${submittedApp.gpsLat},${submittedApp.gpsLng}`;
    const score = submittedApp.aiConfidenceScore ?? 0;

    return (
      <div className="min-h-screen bg-gradient-to-b from-[#0F766E] via-[#115E59] to-[#134E4A] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl bg-white text-slate-900 shadow-2xl border border-teal-100 overflow-hidden">
          <div
            className={`px-6 py-7 text-white text-center space-y-3 ${
              isAiActive
                ? 'bg-gradient-to-r from-emerald-600 to-teal-700'
                : 'bg-gradient-to-r from-amber-600 to-orange-600'
            }`}
          >
            <div className="w-16 h-16 mx-auto rounded-2xl bg-white/15 border border-white/30 flex items-center justify-center">
              {isAiActive ? (
                <Sparkles className="w-10 h-10 text-[#FFE500]" />
              ) : (
                <CheckCircle2 className="w-10 h-10 text-[#FFE500]" />
              )}
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/20 text-xs font-black">
              <Bot className="w-4 h-4" />
              <span>स्मार्ट स्कोर: {score}%</span>
            </div>
            <h1 className="font-display font-extrabold text-xl">
              {isAiActive
                ? '🤖✅ स्मार्ट सत्यापित व सक्रिय!'
                : '⏳ KYC आवेदन एडमिन रिव्यू में है'}
            </h1>
            <p className="text-sm font-bold text-white/95 leading-relaxed">
              {isAiActive
                ? 'बधाई हो! ऑटो-सिस्टम ने आपकी लाइव सेल्फ़ी, दुकान की फ़ोटो, GPS और OTP को सफलतापूर्वक सत्यापित कर दिया है — आपकी दुकान तुरंत चालू हो गई है।'
                : 'आपका KYC आवेदन जमा हो गया है — एडमिन की जाँच और मंज़ूरी के बाद आपकी दुकान चालू हो जाएगी।'}
            </p>
          </div>

          <div className="p-6 space-y-4">
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs text-slate-700">
              <div className="flex justify-between gap-2">
                <span className="font-bold text-slate-500">दुकान का नाम:</span>
                <span className="font-extrabold text-slate-900 text-right">
                  {submittedApp.shopName}
                </span>
              </div>
              {submittedApp.shopCategory && (
                <div className="flex justify-between gap-2">
                  <span className="font-bold text-slate-500">दुकान की श्रेणी:</span>
                  <span className="font-extrabold text-teal-800 text-right">
                    {submittedApp.shopCategory}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2">
                <span className="font-bold text-slate-500">मालिक का नाम:</span>
                <span className="font-extrabold text-slate-900 text-right">
                  {submittedApp.ownerName}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-bold text-slate-500">मोबाइल (Login ID):</span>
                <span className="font-mono font-extrabold text-slate-900">
                  +91 {submittedApp.mobile}
                </span>
              </div>
              {issuedLoginPin && (
                <div className="flex justify-between gap-2">
                  <span className="font-bold text-slate-500">
                    आपका Seller Login PIN:
                  </span>
                  <span className="font-mono font-black text-teal-900 bg-teal-100 px-2 py-0.5 rounded-md tracking-widest">
                    {issuedLoginPin}
                  </span>
                </div>
              )}
              <div className="flex justify-between gap-2 pt-1 border-t border-slate-200">
                <span className="font-bold text-slate-500">जांच स्टेटस:</span>
                <span
                  className={`px-2 py-0.5 rounded-full font-extrabold ${
                    isAiActive
                      ? 'bg-emerald-100 text-emerald-900'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {isAiActive
                    ? '✅ स्मार्ट सत्यापित व सक्रिय'
                    : '⏳ Pending Owner Review'}
                </span>
              </div>
              {submittedApp.aiSummary && (
                <p className="pt-1.5 border-t border-slate-200 text-[11px] font-semibold text-slate-600">
                  🤖 {submittedApp.aiSummary}
                </p>
              )}
              {Array.isArray(submittedApp.aiFlags) &&
                submittedApp.aiFlags.length > 0 && (
                  <div className="pt-1 text-[11px] font-bold text-amber-800 space-y-0.5">
                    {submittedApp.aiFlags.map((flag, i) => (
                      <p key={i}>• {flag}</p>
                    ))}
                  </div>
                )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                <img
                  src={submittedApp.liveSelfieUrl}
                  alt="Live Owner Selfie"
                  className="w-full h-24 object-cover"
                  loading="lazy"
                  decoding="async"
                />
                <p className="text-[10px] font-bold text-center text-slate-600 py-1">
                  📸 सेल्फ़ी ({submittedApp.aiSelfieScore ?? score}%)
                </p>
              </div>
              <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                <img
                  src={submittedApp.liveShopPhotoUrl}
                  alt="Live Shop Photo"
                  className="w-full h-24 object-cover"
                  loading="lazy"
                  decoding="async"
                />
                <p className="text-[10px] font-bold text-center text-slate-600 py-1">
                  🏪 दुकान ({submittedApp.aiShopScore ?? score}%)
                </p>
              </div>
            </div>

            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[40px] rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold flex items-center justify-center gap-1.5"
            >
              <MapPin className="w-4 h-4 text-rose-600" />
              <span>कैप्चर की गई GPS लोकेशन देखें</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>

            {isAiActive && autoActivatedSeller && onAutoActivated ? (
              <button
                type="button"
                onClick={() => onAutoActivated(autoActivatedSeller)}
                className="w-full min-h-[50px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-display font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg cursor-pointer"
              >
                <Store className="w-5 h-5 text-[#FFE500]" />
                <span>🏪 अभी अपना Seller Dashboard खोलें</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onBackToLogin}
                className="w-full min-h-[48px] rounded-xl bg-[#0F766E] hover:bg-[#115E59] text-white font-display font-extrabold text-sm flex items-center justify-center gap-2 shadow-md cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>दुकानदार लॉगिन पेज पर वापस जाएं</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // STAGE 2 & 3: EMBEDDED AUTO-STARTING LIVE AI CAMERA (FRONT SELFIE → BACK SHOP + AUTO GPS)
  if (stage === 'camera_selfie' || stage === 'camera_shop') {
    const isSelfie = stage === 'camera_selfie';
    const lightOk = liveMetrics.brightness >= 42 && liveMetrics.brightness <= 240;
    const sharpOk = liveMetrics.sharpness >= 7;
    const faceOk = !isSelfie || liveMetrics.skinRatio >= 0.05;

    return (
      <div className="min-h-screen bg-gradient-to-b from-[#0F766E] via-[#115E59] to-[#134E4A] py-4 px-3 sm:px-4 flex flex-col items-center justify-center">
        <div className="w-full max-w-lg rounded-3xl bg-slate-900 text-white shadow-2xl border border-teal-500/40 overflow-hidden">
          {/* Header */}
          <div className="px-4 py-3.5 bg-gradient-to-r from-[#0F766E] to-[#115E59] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-[#FFE500] text-slate-950 text-[10px] font-black">
                  {isSelfie ? 'STEP 1 / 2 · FRONT CAMERA' : 'STEP 2 / 2 · CAMERA / GALLERY'}
                </span>
                <span className="text-[10px] font-bold text-teal-100">
                  {isSelfie ? '📸 लाइव सेल्फ़ी' : '📁 गैलरी व कैमरा दोनों उपलब्ध'}
                </span>
              </div>
              <h2 className="font-display font-extrabold text-sm sm:text-base truncate mt-1">
                {isSelfie
                  ? '📸 लाइव स्मार्ट सेल्फ़ी वेरिफिकेशन'
                  : '🏪 दुकान के बोर्ड/काउंटर की फ़ोटो (कैमरा या गैलरी)'}
              </h2>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <HindiVoiceToggleButton tone="dark" compact />
              <button
                type="button"
                onClick={() => {
                  stopCameraStream();
                  setStage('details');
                }}
                className="h-9 px-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>विवरण</span>
              </button>
            </div>
          </div>

          {/* Hindi Live Voice/Text Guide Strip */}
          <div className="px-4 py-2.5 bg-teal-950/90 border-b border-teal-800/70 text-center">
            <p className="text-xs sm:text-sm font-extrabold text-[#FFE500] leading-snug">
              {isSelfie
                ? 'कृपया गोले के अंदर अपना चेहरा रखें, स्मार्ट जांच आपकी पहचान जाँच रहा है...'
                : 'अपनी दुकान के बोर्ड/काउंटर की लाइव फ़ोटो खींचें या नीचे गैलरी से 3D/सेव्ड फ़ोटो चुनें...'}
            </p>
          </div>

          {/* Embedded Live Camera Viewport */}
          <div className="relative bg-black aspect-[4/3] w-full flex items-center justify-center overflow-hidden">
            {cameraError ? (
              <div className="p-6 text-center space-y-3">
                <AlertTriangle className="w-10 h-10 text-amber-400 mx-auto" />
                <p className="text-xs font-bold text-amber-100 leading-relaxed">
                  {cameraError}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const current = stage;
                    setStage('details');
                    window.setTimeout(() => setStage(current), 60);
                  }}
                  className="px-4 py-2.5 rounded-xl bg-[#FFE500] text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>कैमरा दोबारा खोलें</span>
                </button>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover ${
                    isSelfie ? '-scale-x-100' : ''
                  }`}
                />

                {/* Step 1: Live Face-Oval Frame Overlay */}
                {isSelfie && cameraReady && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div
                      className={`w-44 h-56 sm:w-48 sm:h-64 rounded-[999px] border-4 transition-colors duration-300 shadow-[0_0_0_9999px_rgba(2,6,23,0.45)] flex items-end justify-center pb-3 ${
                        lightOk && sharpOk && faceOk
                          ? 'border-emerald-400'
                          : 'border-[#FFE500]'
                      }`}
                    >
                      {autoScanCountdown !== null && !cameraInspecting && (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-600/90 text-white text-[11px] font-black">
                          🤖 ऑटो-स्कैन: {autoScanCountdown}s
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Step 2: Live Shop Board / Counter Frame Overlay */}
                {!isSelfie && cameraReady && (
                  <div className="pointer-events-none absolute inset-5 rounded-2xl border-2 border-dashed border-[#FFE500]/90 flex items-end justify-center pb-2">
                    <span className="px-2.5 py-0.5 rounded-md bg-slate-950/75 text-[11px] font-extrabold text-[#FFE500]">
                      🏪 दुकान का बोर्ड / काउंटर इस बॉक्स में रखें
                    </span>
                  </div>
                )}

                {!cameraReady && (
                  <div className="absolute inset-0 bg-slate-950/80 flex flex-col items-center justify-center gap-2">
                    <Loader2 className="w-8 h-8 animate-spin text-[#FFE500]" />
                    <span className="text-xs font-bold text-slate-200">
                      {isSelfie
                        ? 'फ्रंट कैमरा अपने आप खुल रहा है...'
                        : 'बैक कैमरा और GPS चालू हो रहा है...'}
                    </span>
                  </div>
                )}

                {cameraInspecting && (
                  <div className="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center gap-2.5 px-4 text-center">
                    <Bot className="w-10 h-10 text-[#FFE500] animate-bounce" />
                    <p className="text-sm font-extrabold text-white">
                      🤖 स्मार्ट जांच लाइव फ़ोटो देख रही है...
                    </p>
                    <p className="text-[11px] text-teal-200">
                      स्पष्टता, रोशनी और वास्तविकता की जाँच (1-2 सेकंड)
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Live AI Quality Indicators + Auto GPS Bar */}
          <div className="p-4 space-y-3 bg-slate-900">
            {cameraReady && !cameraError && (
              <div className="flex flex-wrap items-center justify-center gap-2 text-[11px] font-extrabold">
                <span
                  className={`px-2.5 py-1 rounded-full ${
                    lightOk
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  }`}
                >
                  {lightOk ? '✅ रोशनी ठीक है' : '⚠️ रोशनी कम/ज़्यादा'}
                </span>
                <span
                  className={`px-2.5 py-1 rounded-full ${
                    sharpOk
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                  }`}
                >
                  {sharpOk ? '✅ फ़ोटो साफ़ है' : '⚠️ कैमरा स्थिर रखें'}
                </span>
                {isSelfie && (
                  <span
                    className={`px-2.5 py-1 rounded-full ${
                      faceOk
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                    }`}
                  >
                    {faceOk ? '✅ चेहरा गोले में है' : '👤 चेहरा गोले में लाएं'}
                  </span>
                )}
              </div>
            )}

            {/* Step 2 Auto-GPS Status Strip */}
            {!isSelfie && (
              <div className="p-2.5 rounded-xl bg-slate-800 border border-slate-700 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  {gpsBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#FFE500] shrink-0" />
                  ) : gpsLat !== null && gpsLng !== null ? (
                    <MapPin className="w-4 h-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Navigation className="w-4 h-4 text-amber-400 shrink-0" />
                  )}
                  <span className="font-bold text-slate-200 truncate">
                    {gpsBusy
                      ? '📍 दुकान की GPS लोकेशन अपने आप लॉक हो रही है...'
                      : gpsLat !== null && gpsLng !== null
                        ? `✅ GPS लॉक: ${gpsLat.toFixed(5)}, ${gpsLng.toFixed(5)}${typeof gpsAccuracy === 'number' ? ` (±${gpsAccuracy}m)` : ''}`
                        : gpsError || '📍 GPS लोकेशन लॉक करना आवश्यक है'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={gpsBusy}
                  onClick={captureGpsAutomatically}
                  className="px-2.5 py-1 rounded-lg bg-teal-700 hover:bg-teal-600 text-white text-[11px] font-extrabold cursor-pointer shrink-0"
                >
                  {gpsLat !== null ? 'अपडेट GPS' : '📍 GPS प्राप्त करें'}
                </button>
              </div>
            )}

            {/* Instant AI Feedback / Rejection Banner */}
            {cameraFeedback && (
              <div
                className={`p-3 rounded-xl text-xs font-extrabold flex items-start gap-2 ${
                  cameraFeedback.type === 'error'
                    ? 'bg-red-500/20 border border-red-400 text-red-100'
                    : cameraFeedback.type === 'success'
                      ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-100'
                      : 'bg-teal-500/20 border border-teal-400 text-teal-100'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{cameraFeedback.text}</span>
              </div>
            )}

            {/* Primary Live Capture & AI Scan CTA */}
            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={!cameraReady || cameraInspecting || Boolean(cameraError)}
                onClick={() => void handleCaptureAndInspectFrame()}
                className="w-full min-h-[52px] px-5 rounded-2xl bg-[#FFE500] hover:bg-yellow-300 disabled:opacity-50 text-slate-950 font-display font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg cursor-pointer"
              >
                {cameraInspecting ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Camera className="w-5 h-5" />
                )}
                <span>
                  {isSelfie
                    ? '📸 लाइव सेल्फ़ी लें और स्मार्ट जांच करें'
                    : '🏪 दुकान की लाइव फ़ोटो लें और स्मार्ट जांच करें'}
                </span>
              </button>

              {!isSelfie && (
                <label className="w-full min-h-[46px] px-4 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-teal-400/50 text-teal-100 font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors">
                  {galleryShopBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#FFE500]" />
                  ) : (
                    <ImagePlus className="w-4 h-4 text-[#FFE500]" />
                  )}
                  <span>
                    📁 गैलरी / फ़ाइलें से दुकान फ़ोटो चुनें (3D / पोस्टर / सेव्ड फ़ोटो)
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    disabled={galleryShopBusy || cameraInspecting}
                    onChange={(e) => void handleUploadShopPhotoFromGallery(e)}
                    className="hidden"
                  />
                </label>
              )}

              {!isSelfie && liveShopPhotoDataUrl && gpsLat !== null && gpsLng !== null && (
                <button
                  type="button"
                  onClick={() => void handleContinueWithCapturedShopAndGps()}
                  className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>✅ चुनी/कैप्चर की गई फ़ोटो व GPS के साथ स्मार्ट जांच पूरा करें</span>
                </button>
              )}

              {!isSelfie && (
                <button
                  type="button"
                  onClick={() => {
                    setCameraFeedback(null);
                    setStage('camera_selfie');
                  }}
                  className="text-[11px] font-bold text-teal-200 hover:text-white underline text-center cursor-pointer"
                >
                  ← सेल्फ़ी दोबारा खींचें (Retake Selfie)
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // STAGE 1: SELLER DETAILS + 4-DIGIT OTP + PIN (AUTO-OPENS LIVE AI CAMERA ON COMPLETION)
  return (
    <div className="min-h-screen bg-gradient-to-b from-[#0F766E] via-[#115E59] to-[#134E4A] py-5 px-3 sm:px-4 flex flex-col items-center">
      <div className="w-full max-w-xl rounded-3xl bg-white text-slate-900 shadow-2xl border border-teal-100 overflow-hidden">
        {/* Top Header */}
        <div className="bg-gradient-to-r from-[#0F766E] to-[#0D9488] px-5 py-5 text-white">
          <div className="flex items-center justify-between gap-2 mb-3">
            <button
              type="button"
              onClick={onBackToLogin}
              className="min-h-[36px] px-3 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>लॉगिन पर वापस</span>
            </button>
            <div className="flex items-center gap-1.5 flex-wrap">
              <HindiVoiceToggleButton tone="dark" compact />
              <span className="px-2.5 py-1 rounded-full bg-[#FFE500] text-slate-900 text-[11px] font-black inline-flex items-center gap-1">
                <Bot className="w-3.5 h-3.5" />
                <span>स्मार्ट ऑटो-जांच</span>
              </span>
            </div>
          </div>
          <h1 className="font-display font-extrabold text-lg sm:text-xl flex items-center gap-2">
            <Store className="w-6 h-6 text-[#FFE500] shrink-0" />
            <span>नया दुकानदार रजिस्ट्रेशन (लाइव कैमरा KYC)</span>
          </h1>
          <p className="text-xs text-teal-100 mt-1">
            विवरण व OTP भरते ही लाइव कैमरा अपने आप खुलेगा — लाइव सेल्फ़ी व दुकान
            की फ़ोटो पास होते ही आपकी दुकान तुरंत चालू हो जाएगी!
          </p>
        </div>

        {/* Privacy Notice + Quick Hindi Audio Intro */}
        <div className="mx-5 mt-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 flex-1 min-w-[200px]">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              कोई आधार या पैन नंबर नहीं लिया जाता। गैलरी अपलोड बंद है — केवल लाइव कैमरा
              कैमरा सेल्फ़ी, दुकान की लाइव फ़ोटो, OTP और GPS से 60 सेकंड में ऑटो-वेरिफिकेशन।
            </span>
          </div>
          <FieldVoiceButton
            fieldKey="seller-kyc-intro"
            label="पूरा निर्देश सुनें"
            text="नमस्ते दुकानदार भाई! यहाँ कोई आधार या पैन कार्ड नहीं लगता। बस अपना नाम, मोबाइल नंबर ओ टी पी, दुकान का पता लिखें, फिर लाइव कैमरे से अपनी सेल्फ़ी और दुकान की फ़ोटो लें। ए आई आपकी दुकान को 60 सेकंड में चालू कर देगा।"
          />
        </div>

        <form onSubmit={handleProceedToCamera} className="p-5 space-y-5">
          {detailsError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{detailsError}</span>
            </div>
          )}

          {/* Zero-Typing Voice Assistant Notice */}
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-extrabold text-amber-950">
              🎙️ टाइप करने की ज़रूरत नहीं! हर बॉक्स के पास &quot;बोलकर भरें&quot; बटन दबाकर हिंदी में बोल सकते हैं।
            </p>
            {voiceStatusMsg && (
              <span className="text-[11px] font-bold text-teal-800">
                {voiceStatusMsg}
              </span>
            )}
          </div>

          {/* Owner & Mobile OTP */}
          <div className="space-y-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
            <p className="text-xs font-black uppercase tracking-wider text-teal-800">
              1. मालिक का विवरण और 4-अंकों का मोबाइल OTP
            </p>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  👤 मालिक का पूरा नाम (Owner Full Name) *
                </label>
                <div className="flex items-center gap-1">
                  <HindiVoiceMicButton
                    compact
                    promptSpeech="अपना पूरा नाम हिंदी में बोलें।"
                    onTranscript={(t) => {
                      setOwnerName(t.trim());
                      setVoiceStatusMsg(`🎙️ नाम लिखा: ${t.trim()}`);
                    }}
                    onUnsupportedOrError={(msg) => setVoiceStatusMsg(msg)}
                  />
                  <FieldVoiceButton
                    fieldKey="seller-kyc-ownerName"
                    text="इस बॉक्स में दुकान के मालिक का पूरा नाम लिखें, जैसे राजेश शर्मा।"
                  />
                </div>
              </div>
              <div className="relative">
                <User className="w-4 h-4 text-teal-600 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={ownerName}
                  onFocus={() =>
                    speakField(
                      'seller-kyc-ownerName',
                      'इस बॉक्स में दुकान के मालिक का पूरा नाम लिखें।'
                    )
                  }
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="उदा. राजेश शर्मा"
                  className="w-full h-11 pl-9 pr-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  📱 मोबाइल नंबर (10 Digits — मुख्य OTP वेरिफिकेशन) *
                </label>
                <div className="flex items-center gap-1">
                  <HindiVoiceMicButton
                    compact
                    promptSpeech="अपना 10 अंकों का मोबाइल नंबर बोलें।"
                    onTranscript={(t) => {
                      const digits = t.replace(/\D/g, '').slice(-10);
                      if (digits) {
                        setMobile(digits);
                        setOtpError('');
                        setVoiceStatusMsg(`🎙️ नंबर: ${digits}`);
                      }
                    }}
                    onUnsupportedOrError={(msg) => setVoiceStatusMsg(msg)}
                  />
                  <FieldVoiceButton
                    fieldKey="seller-kyc-mobile"
                    text="यहाँ अपना 10 अंकों का मोबाइल नंबर डालें और पास वाले 4 अंक ओ टी पी भेजें बटन पर दबाएं।"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Phone className="w-4 h-4 text-teal-600 absolute left-3 top-1/2 -translate-y-1/2" />
                  <span className="absolute left-8 top-1/2 -translate-y-1/2 text-xs font-mono font-extrabold text-slate-500">
                    +91
                  </span>
                  <input
                    type="tel"
                    inputMode="tel"
                    maxLength={16}
                    required
                    value={mobile}
                    onFocus={() =>
                      speakField(
                        'seller-kyc-mobile',
                        'यहाँ अपना 10 अंकों का मोबाइल नंबर लिखें, फिर ओ टी पी भेजें बटन दबाएं।'
                      )
                    }
                    onChange={(e) => {
                      const next = normalizePhoneIndiaDigits(e.target.value);
                      setMobile(next);
                      setOtpError('');
                      setGmailOtpError('');
                      if (next !== otpVerifiedMobile) {
                        setOtpProofToken('');
                        setOtpVerifiedMobile('');
                        setOtpVerifiedVia('');
                        setVerifiedGmailAddress('');
                        setOtpSentCode('');
                        setGmailOtpSent(false);
                        setGmailOtpPreviewCode('');
                      }
                    }}
                    placeholder="9876543210"
                    className="w-full h-11 pl-16 pr-3 rounded-xl bg-white border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <button
                  type="button"
                  disabled={
                    otpSending || mobile.length !== 10 || mobileOtpCooldown > 0
                  }
                  onClick={() => void handleSendOtp()}
                  className="min-h-[44px] px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {otpSending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>
                    {mobileOtpCooldown > 0
                      ? `दोबारा भेजें (${mobileOtpCooldown}s)`
                      : otpSentCode
                        ? 'दोबारा OTP भेजें'
                        : '4-अंक OTP भेजें'}
                  </span>
                </button>
              </div>

              <p className="mt-1 text-[10px] font-bold text-slate-600">
                ℹ️ सीधा SMS OTP अभी वैकल्पिक/पेंडिंग है — कोई SMS शुल्क नहीं कटता। मुफ़्त Gmail OTP या प्रीव्यू OTP से तुरंत सत्यापित करें।
              </p>

              {mobileOtpStatusMsg && !isMobileOtpVerified && (
                <p className="mt-1.5 text-[11px] font-bold text-teal-800 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1.5">
                  ℹ️ {mobileOtpStatusMsg}
                </p>
              )}

              {otpError && (
                <p className="mt-1.5 text-xs font-bold text-red-700">
                  ⚠️ {otpError}
                </p>
              )}

              {isMobileOtpVerified && (
                <div className="mt-2 p-2.5 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-extrabold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    {otpVerifiedVia === 'gmail'
                      ? `✅ सत्यापित (${verifiedGmailAddress} · +91 ${otpVerifiedMobile})`
                      : `✅ मोबाइल नंबर (+91 ${otpVerifiedMobile}) OTP से सत्यापित!`}
                  </span>
                </div>
              )}

              {!isMobileOtpVerified && otpSentCode && (
                <div className="mt-2.5 p-3 rounded-xl bg-emerald-50 border-2 border-emerald-400 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-emerald-900">
                      🔐 आपका 4-अंकों का सत्यापन OTP (5 मिनट मान्य):
                    </span>
                    <div className="flex items-center gap-2">
                      <FieldVoiceButton
                        fieldKey="seller-kyc-otp-box"
                        text={`आपका 4 अंकों का ओ टी पी ${otpSentCode.split('').join(' ')} है। इसे नीचे लिखकर सत्यापित करें।`}
                      />
                      <span className="px-3 py-1 rounded-lg bg-emerald-700 text-white font-mono font-black text-lg tracking-[0.25em]">
                        {otpSentCode}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="tel"
                      inputMode="numeric"
                      maxLength={4}
                      value={otpInput}
                      onFocus={() =>
                        speakField(
                          'seller-kyc-otp-input',
                          'ऊपर हरा बॉक्स में दिख रहा 4 अंकों का ओ टी पी यहाँ लिखें और सत्यापित करें दबाएं।'
                        )
                      }
                      onChange={(e) => {
                        setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                        setOtpError('');
                      }}
                      placeholder="4-अंक का OTP लिखें"
                      className="flex-1 min-w-[140px] h-11 px-3 rounded-xl bg-white border-2 border-emerald-300 font-mono font-black text-base tracking-[0.3em] text-center text-slate-900 focus:outline-none focus:border-emerald-600"
                    />
                    <button
                      type="button"
                      disabled={otpVerifying || otpInput.length !== 4}
                      onClick={() => void handleVerifyOtp()}
                      className="min-h-[44px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      {otpVerifying ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>OTP सत्यापित करें</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Optional Gmail OTP Fallback (Strictly Optional — Backup Only) */}
              {!isMobileOtpVerified && (
                <div className="mt-3 pt-2.5 border-t border-slate-200/80">
                  <button
                    type="button"
                    onClick={() => setShowGmailOtpOption((v) => !v)}
                    className="text-[11px] font-extrabold text-teal-800 hover:text-teal-950 inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>
                      {showGmailOtpOption
                        ? 'वैकल्पिक Gmail OTP छुपाएँ ▲'
                        : 'मोबाइल OTP नहीं मिल रहा? Gmail OTP से सत्यापित करें (वैकल्पिक) ▼'}
                    </span>
                  </button>

                  {showGmailOtpOption && (
                    <div className="mt-2 p-3 rounded-xl bg-white border border-slate-200 space-y-2.5">
                      <p className="text-[11px] font-bold text-slate-600">
                        📧 Gmail ID (वैकल्पिक — खाली छोड़ सकते हैं। Mobile OTP मुख्य है; OTP आपके दिए हुए Gmail पर ही भेजा जाएगा।)
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <div className="relative flex-1 min-w-[190px]">
                          <Mail className="w-4 h-4 text-teal-600 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="email"
                            value={backupGmail}
                            onChange={(e) => {
                              setBackupGmail(e.target.value);
                              setGmailOtpError('');
                              setGmailOtpSent(false);
                              setGmailOtpPreviewCode('');
                            }}
                            placeholder="yourname@gmail.com (वैकल्पिक)"
                            className="w-full h-11 pl-9 pr-3 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                          />
                        </div>
                        <button
                          type="button"
                          disabled={
                            gmailOtpSending ||
                            gmailOtpCooldown > 0 ||
                            mobile.length !== 10 ||
                            !backupGmail.trim()
                          }
                          onClick={() => void handleSendGmailOtp()}
                          className="min-h-[44px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          {gmailOtpSending ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <Mail className="w-4 h-4" />
                          )}
                          <span>
                            {gmailOtpCooldown > 0
                              ? `दोबारा भेजें (${gmailOtpCooldown}s)`
                              : 'Gmail पर OTP भेजें'}
                          </span>
                        </button>
                      </div>

                      {gmailOtpError && (
                        <p className="text-xs font-bold text-red-700">
                          ⚠️ {gmailOtpError}
                        </p>
                      )}

                      {gmailOtpStatusMsg && (
                        <p className="text-[11px] font-bold text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
                          ✅ {gmailOtpStatusMsg}
                        </p>
                      )}

                      <div className="pt-1 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[10px] font-bold text-slate-600">
                          Gmail में देरी हो तो Spam/Promotions देखें या:
                        </span>
                        <button
                          type="button"
                          disabled={tgBackupBusy || tgBackupCooldown > 0}
                          onClick={() =>
                            void handleRequestOnboardingTelegramBackup()
                          }
                          className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 border border-slate-300 text-slate-800 text-[10px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {tgBackupBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <ShieldCheck className="w-3 h-3 text-teal-700" />
                          )}
                          <span>
                            {tgBackupCooldown > 0
                              ? `Telegram (${tgBackupCooldown}s)`
                              : 'Telegram बैकअप अलर्ट'}
                          </span>
                        </button>
                      </div>
                      {tgBackupStatus && (
                        <p className="text-[10px] font-bold text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-2 py-1">
                          🔔 {tgBackupStatus}
                        </p>
                      )}

                      {gmailOtpSent && (
                        <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-200 space-y-2">
                          {gmailOtpPreviewCode && (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-extrabold text-teal-900">
                                🔐 प्रीव्यू OTP (5 मिनट मान्य):
                              </span>
                              <span className="px-2.5 py-0.5 rounded-lg bg-teal-800 text-white font-mono font-black text-base tracking-[0.25em]">
                                {gmailOtpPreviewCode}
                              </span>
                            </div>
                          )}
                          <div className="flex flex-wrap gap-2">
                            <input
                              type="tel"
                              inputMode="numeric"
                              maxLength={6}
                              value={gmailOtpInput}
                              onChange={(e) => {
                                setGmailOtpInput(
                                  e.target.value.replace(/\D/g, '').slice(0, 6)
                                );
                                setGmailOtpError('');
                              }}
                              placeholder="6-अंक का Gmail OTP लिखें"
                              className="flex-1 min-w-[150px] h-11 px-3 rounded-xl bg-white border-2 border-teal-300 font-mono font-black text-base tracking-[0.25em] text-center text-slate-900 focus:outline-none focus:border-teal-600"
                            />
                            <button
                              type="button"
                              disabled={
                                gmailOtpVerifying || gmailOtpInput.length !== 6
                              }
                              onClick={() => void handleVerifyGmailOtp()}
                              className="min-h-[44px] px-4 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {gmailOtpVerifying ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-4 h-4" />
                              )}
                              <span>OTP सत्यापित करें</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Shop Details */}
          <div className="space-y-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
            <p className="text-xs font-black uppercase tracking-wider text-teal-800">
              2. दुकान का नाम, श्रेणी, पूरा पता और पिनकोड
            </p>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  🏪 दुकान का नाम (Shop Name) *
                </label>
                <div className="flex items-center gap-1">
                  <HindiVoiceMicButton
                    compact
                    promptSpeech="अपनी दुकान का नाम बोलें, जैसे शर्मा गारमेंट्स।"
                    onTranscript={(t) => {
                      setShopName(t.trim());
                      setVoiceStatusMsg(`🎙️ दुकान: ${t.trim()}`);
                    }}
                    onUnsupportedOrError={(msg) => setVoiceStatusMsg(msg)}
                  />
                  <FieldVoiceButton
                    fieldKey="seller-kyc-shopName"
                    text="यहाँ अपनी दुकान का पूरा नाम लिखें, जो आपके बोर्ड पर लिखा है।"
                  />
                </div>
              </div>
              <input
                type="text"
                required
                value={shopName}
                onFocus={() =>
                  speakField(
                    'seller-kyc-shopName',
                    'यहाँ अपनी दुकान का पूरा नाम लिखें, जैसे शर्मा गारमेंट्स।'
                  )
                }
                onChange={(e) => setShopName(e.target.value)}
                placeholder="उदा. Sharma Garments & Footwear"
                className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  🏷️ दुकान की श्रेणी (Shop Category) *
                </label>
                <FieldVoiceButton
                  fieldKey="seller-kyc-shopCategory"
                  text="आपकी दुकान में किस तरह का सामान बिकता है, सही श्रेणी चुनें।"
                />
              </div>
              <select
                value={shopCategory}
                onFocus={() =>
                  speakField(
                    'seller-kyc-shopCategory',
                    'यहाँ से अपनी दुकान की सही श्रेणी चुनें।'
                  )
                }
                onChange={(e) => setShopCategory(e.target.value)}
                className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
              >
                {SHOP_CATEGORY_OPTIONS.map((opt) => (
                  <option key={opt} value={opt.split(' (')[0]}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  📍 दुकान का पूरा पता (Full Shop Address / Landmark) *
                </label>
                <div className="flex items-center gap-1">
                  <HindiVoiceMicButton
                    compact
                    promptSpeech="अपनी दुकान का पूरा पता और पास की पहचान बोलें।"
                    onTranscript={(t) => {
                      setShopAddress(t.trim());
                      setVoiceStatusMsg(`🎙️ पता जोड़ा गया`);
                    }}
                    onUnsupportedOrError={(msg) => setVoiceStatusMsg(msg)}
                  />
                  <FieldVoiceButton
                    fieldKey="seller-kyc-shopAddress"
                    text="यहाँ अपनी दुकान का पूरा पता, बाज़ार या मोहल्ले का नाम और नज़दीकी पहचान लिखें।"
                  />
                </div>
              </div>
              <textarea
                rows={2}
                required
                value={shopAddress}
                onFocus={() =>
                  speakField(
                    'seller-kyc-shopAddress',
                    'यहाँ अपनी दुकान का पूरा पता और नज़दीकी लैंडमार्क लिखें ताकि डिलीवरी बॉय आसानी से सामान उठा सके।'
                  )
                }
                onChange={(e) => setShopAddress(e.target.value)}
                placeholder="उदा. Main Market, Soron Gate, Gandhi Murti के पास"
                className="w-full p-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-extrabold text-slate-700">
                    🏙️ शहर / कस्बा (City / Town) *
                  </label>
                  <div className="flex items-center gap-1">
                    <HindiVoiceMicButton
                      compact
                      promptSpeech="अपने शहर या कस्बे का नाम बोलें।"
                      onTranscript={(t) => setCity(t.trim())}
                      onUnsupportedOrError={(msg) => setVoiceStatusMsg(msg)}
                    />
                    <FieldVoiceButton
                      fieldKey="seller-kyc-city"
                      text="यहाँ अपने शहर या कस्बे का नाम लिखें, जैसे कासगंज।"
                    />
                  </div>
                </div>
                <input
                  type="text"
                  required
                  value={city}
                  onFocus={() =>
                    speakField(
                      'seller-kyc-city',
                      'यहाँ अपने शहर या कस्बे का नाम लिखें।'
                    )
                  }
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Kasganj"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-extrabold text-slate-700">
                    📮 6-अंकों का पिनकोड (PIN Code) *
                  </label>
                  <div className="flex items-center gap-1">
                    <HindiVoiceMicButton
                      compact
                      promptSpeech="अपना 6 अंकों का पिन कोड बोलें।"
                      onTranscript={(t) => {
                        const p = t.replace(/\D/g, '').slice(0, 6);
                        if (p) setPincode(p);
                      }}
                      onUnsupportedOrError={(msg) => setVoiceStatusMsg(msg)}
                    />
                    <FieldVoiceButton
                      fieldKey="seller-kyc-pincode"
                      text="यहाँ अपने इलाके का 6 अंकों का पिन कोड लिखें, जैसे 2 0 7 1 2 3।"
                    />
                  </div>
                </div>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={pincode}
                  onFocus={() =>
                    speakField(
                      'seller-kyc-pincode',
                      'यहाँ अपने क्षेत्र का 6 अंकों का पिन कोड डालें।'
                    )
                  }
                  onChange={(e) =>
                    setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="207123"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>
          </div>

          {/* GST & Bank Account Details for Payout Settlements */}
          <div className="space-y-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-black uppercase tracking-wider text-teal-800">
                3. GST व बैंक खाता विवरण (GST &amp; Bank Payout Details)
              </p>
              <FieldVoiceButton
                fieldKey="seller-kyc-bank"
                text="यहाँ अपना जी एस टी नंबर अगर हो तो डालें, और पेमेंट मंगाने के लिए बैंक खाता नंबर, आई एफ एस सी कोड व यू पी आई आई डी भरें।"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  🧾 GSTIN नंबर (Optional — यदि उपलब्ध हो)
                </label>
                <input
                  type="text"
                  maxLength={15}
                  value={gstNumber}
                  onChange={(e) =>
                    setGstNumber(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15)
                    )
                  }
                  placeholder="उदा. 09AABCU9603R1ZM"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 font-mono text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  🪪 PAN नंबर (Optional — यदि उपलब्ध हो)
                </label>
                <input
                  type="text"
                  maxLength={10}
                  value={panNumber}
                  onChange={(e) =>
                    setPanNumber(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)
                    )
                  }
                  placeholder="उदा. ABCDE1234F"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 font-mono text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <p className="text-[10px] font-bold text-amber-800 mt-1">
                  ⏳ वेरिफिकेशन पूरा होने तक पेआउट होल्ड (Payout Hold) रहेगा।
                </p>
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  🏦 बैंक का नाम (Bank Name)
                </label>
                <input
                  type="text"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="उदा. State Bank of India / HDFC"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  👤 खाताधारक का नाम (Account Holder Name)
                </label>
                <input
                  type="text"
                  value={bankAccountHolder}
                  onChange={(e) => setBankAccountHolder(e.target.value)}
                  placeholder="बैंक पासबुक के अनुसार पूरा नाम"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  💳 बैंक खाता संख्या (Account Number)
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={20}
                  value={bankAccountNumber}
                  onChange={(e) =>
                    setBankAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 20))
                  }
                  placeholder="Account Number"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 font-mono text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  🔢 IFSC कोड (IFSC Code)
                </label>
                <input
                  type="text"
                  maxLength={11}
                  value={bankIfsc}
                  onChange={(e) =>
                    setBankIfsc(
                      e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11)
                    )
                  }
                  placeholder="उदा. SBIN0001234"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 font-mono text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <div>
                <label className="block text-xs font-extrabold text-slate-700 mb-1">
                  📲 सेलर UPI ID (Instant Payouts हेतु)
                </label>
                <input
                  type="text"
                  value={sellerUpiId}
                  onChange={(e) => setSellerUpiId(e.target.value.trim())}
                  placeholder="उदा. shopname@okaxis"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>
          </div>

          {/* Seller Login PIN (Optional — Auto-generated if left blank) */}
          <div className="space-y-2.5 p-4 rounded-2xl bg-slate-50 border border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-black uppercase tracking-wider text-teal-800">
                4. Seller Login PIN (वैकल्पिक — खाली छोड़ने पर ऑटो-PIN बनेगा)
              </p>
              <FieldVoiceButton
                fieldKey="seller-kyc-pin"
                text="यहाँ अपनी पसंद का 4 से 6 अंकों का गुप्त लॉगिन पिन बनाएं, या खाली छोड़ दें तो नया पिन अपने आप बन जाएगा।"
              />
            </div>
            <div>
              <label className="block text-xs font-extrabold text-slate-700 mb-1">
                🔐 पसंद का 4 से 6 अंकों का PIN सेट करें (Optional)
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-teal-600 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={6}
                  value={pin}
                  onFocus={() =>
                    speakField(
                      'seller-kyc-pin',
                      'यहाँ अपनी पसंद का 4 से 6 अंकों का लॉगिन पिन डालें, या खाली छोड़ें।'
                    )
                  }
                  onChange={(e) =>
                    setPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="उदा. 445566 (या खाली छोड़ें)"
                  className="w-full h-11 pl-9 pr-3 rounded-xl bg-white border border-slate-300 font-mono font-black text-base tracking-[0.25em] text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>
          </div>

          {autoOpenSeconds !== null && (
            <div className="p-3 rounded-xl bg-emerald-50 border-2 border-emerald-400 text-emerald-950 text-xs font-extrabold flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-700" />
                <span>
                  ✅ सभी विवरण पूरे! {autoOpenSeconds} सेकंड में लाइव फ्रंट कैमरा
                  अपने आप खुल रहा है...
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setAutoOpenPaused(true);
                  setAutoOpenSeconds(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-[11px] font-extrabold text-emerald-900 cursor-pointer"
              >
                एडिट करें
              </button>
            </div>
          )}

          <button
            type="submit"
            onFocus={() =>
              speakField(
                'seller-kyc-submit',
                'सभी विवरण पूरे होने के बाद लाइव ए आई कैमरा वेरिफिकेशन शुरू करने के लिए यह बटन दबाएं।'
              )
            }
            className="w-full min-h-[52px] rounded-2xl bg-[#0F766E] hover:bg-[#115E59] text-white font-display font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg cursor-pointer"
          >
            <Camera className="w-5 h-5 text-[#FFE500]" />
            <span>🤖 लाइव कैमरा वेरिफिकेशन शुरू करें (Auto-Open Camera)</span>
          </button>
        </form>
      </div>
    </div>
  );
};
