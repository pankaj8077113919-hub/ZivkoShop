import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bike,
  Bot,
  Camera,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Loader2,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Truck,
  User,
} from 'lucide-react';
import { DeliveryPartnerKycApplication, StoreSettings } from '../types';
import { useHindiVoiceGuide } from '../utils/hindiVoiceGuide';
import {
  FieldVoiceButton,
  HindiVoiceToggleButton,
} from './HindiVoiceGuideUI';
import {
  PublicRiderSummary,
  inspectSellerKycFrameOnServer,
  registerDeliveryKycOnServer,
  sendSellerKycOtpOnServer,
  verifySellerKycAiOnServer,
  verifySellerKycOtpOnServer,
} from '../utils/serverAuthClient';
import { saveDeliveryKycApplicationToCloud } from '../utils/firebaseStoreSync';
import { sendNewDeliveryKycOwnerAlerts } from '../utils/ownerNotifications';
import { dispatchAiSecurityAlert } from '../utils/aiSecurityMonitor';

export interface AutoActivatedDeliveryPayload {
  id: string;
  name: string;
  mobile: string;
  vehicleType: string;
  pinVersion: number;
  publicRiders?: PublicRiderSummary[];
}

interface DeliveryKycRegistrationProps {
  storeSettings: StoreSettings;
  onBackToLogin: () => void;
  onSubmitted?: (application: DeliveryPartnerKycApplication) => void;
  onAutoActivated?: (rider: AutoActivatedDeliveryPayload) => void;
}

type KycStage =
  | 'details'
  | 'camera_selfie'
  | 'camera_vehicle'
  | 'verifying'
  | 'done';

interface FrameMetrics {
  brightness: number;
  sharpness: number;
  skinRatio: number;
}

const VEHICLE_OPTIONS = [
  {
    value: 'बाइक / स्कूटी (Bike / Scooty)',
    label: '🏍️ बाइक / स्कूटी (Bike / Scooty)',
    voice: 'बाइक या स्कूटी चुना गया है।',
  },
  {
    value: 'ई-रिक्शा / ऑटो (E-Rickshaw)',
    label: '🛺 ई-रिक्शा / ऑटो (E-Rickshaw)',
    voice: 'ई-रिक्शा या ऑटो चुना गया है।',
  },
  {
    value: 'साइकिल (Bicycle)',
    label: '🚲 साइकिल (Bicycle)',
    voice: 'साइकिल चुना गया है।',
  },
  {
    value: 'पैदल / लोकल (On Foot)',
    label: '🚶 पैदल / लोकल (On Foot)',
    voice: 'पैदल लोकल डिलीवरी चुना गया है।',
  },
];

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

export const DeliveryKycRegistration: React.FC<
  DeliveryKycRegistrationProps
> = ({ storeSettings, onBackToLogin, onSubmitted, onAutoActivated }) => {
  const [stage, setStage] = useState<KycStage>('details');

  // Delivery Partner basic details (Strictly NO Aadhaar / PAN / Driving Licence fields)
  const [fullName, setFullName] = useState('');
  const [mobile, setMobile] = useState('');
  const [vehicleType, setVehicleType] = useState(VEHICLE_OPTIONS[0].value);
  const [homeAddress, setHomeAddress] = useState('');
  const [city, setCity] = useState('Kasganj');
  const [pincode, setPincode] = useState('207123');
  const [pin, setPin] = useState('');
  const [issuedLoginPin, setIssuedLoginPin] = useState('');
  const [autoOpenPaused, setAutoOpenPaused] = useState(false);
  const [autoOpenSeconds, setAutoOpenSeconds] = useState<number | null>(null);
  const [autoScanCountdown, setAutoScanCountdown] = useState<number | null>(
    null
  );

  // Server-verified 4-digit Mobile OTP
  const [otpSending, setOtpSending] = useState(false);
  const [otpSentCode, setOtpSentCode] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [otpProofToken, setOtpProofToken] = useState('');
  const [otpVerifiedMobile, setOtpVerifiedMobile] = useState('');
  const [otpError, setOtpError] = useState('');
  const [detailsError, setDetailsError] = useState('');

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
  const [liveVehiclePhotoDataUrl, setLiveVehiclePhotoDataUrl] = useState('');
  const [selfieQualityScore, setSelfieQualityScore] = useState<number>(0);
  const [vehicleQualityScore, setVehicleQualityScore] = useState<number>(0);

  // Final verification + outcome state
  const [verifyingStatusText, setVerifyingStatusText] = useState(
    '🤖 स्मार्ट जांच आपकी लाइव सेल्फ़ी, वाहन फ़ोटो और GPS लोकेशन की जाँच कर रहा है...'
  );
  const [submittedApp, setSubmittedApp] =
    useState<DeliveryPartnerKycApplication | null>(null);
  const [autoActivatedRider, setAutoActivatedRider] =
    useState<AutoActivatedDeliveryPayload | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const autoOpenedOnceRef = useRef(false);
  const stableFaceTicksRef = useRef(0);
  const captureHandlerRef = useRef<() => void>(() => {});

  const speakHindiGuide = useCallback(
    (text: string) => {
      speakField('delivery-kyc-stage', text, false);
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
    fullName.trim().length >= 2 &&
    isMobileOtpVerified &&
    vehicleType.trim().length >= 2 &&
    homeAddress.trim().length >= 6 &&
    city.trim().length >= 2 &&
    /^\d{6}$/.test(pincode.replace(/\D/g, '').slice(0, 6)) &&
    (pin.length === 0 || /^\d{4,6}$/.test(pin.replace(/\D/g, '').slice(0, 6)));

  // Debounced auto-open Front Camera when required details + OTP are complete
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
    fullName,
    vehicleType,
    homeAddress,
    city,
    pincode,
    pin,
    captureGpsAutomatically,
  ]);

  // Auto-start Front Camera (Step 1: Selfie) or Back Camera (Step 2: Vehicle + GPS)
  useEffect(() => {
    if (stage !== 'camera_selfie' && stage !== 'camera_vehicle') {
      stopCameraStream();
      return undefined;
    }

    let cancelled = false;
    const isSelfie = stage === 'camera_selfie';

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
              'कृपया गोले के अंदर अपना चेहरा रखें, ए आई आपकी लाइव सेल्फ़ी जाँच रहा है।'
            );
          } else {
            speakHindiGuide(
              'अब अपनी बाइक, स्कूटी, ई रिक्शा या डिलीवरी बैग की साफ़ लाइव फ़ोटो खींचें। आपकी लोकेशन भी अपने आप लॉक हो रही है।'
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
  }, [
    stage,
    stopCameraStream,
    captureGpsAutomatically,
    gpsLat,
    gpsLng,
    speakHindiGuide,
  ]);

  // Real-time live frame quality monitor + 4-tick auto-capture for Selfie
  useEffect(() => {
    if (
      !cameraReady ||
      (stage !== 'camera_selfie' && stage !== 'camera_vehicle')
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

  // Cleanup camera & Hindi speech on unmount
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
    if (cleanMobile.length !== 10) {
      const msg = 'कृपया पहले सही 10 अंकों का मोबाइल नंबर डालें।';
      setOtpError(msg);
      speakField('delivery-kyc-otp-err', msg, true);
      return;
    }
    setOtpSending(true);
    const res = await sendSellerKycOtpOnServer(cleanMobile, 'delivery');
    setOtpSending(false);
    if (!res.ok) {
      setOtpError(res.error || 'OTP नहीं भेजा जा सका।');
      return;
    }
    setOtpSentCode(res.otpCode || '');
    setOtpInput('');
    setOtpProofToken('');
    setOtpVerifiedMobile('');
    speakField(
      'delivery-kyc-otp-sent',
      'आपका 4 अंकों का ओ टी पी स्क्रीन पर आ गया है। कृपया इसे नीचे बॉक्स में लिखकर ओ टी पी सत्यापित करें बटन दबाएं।',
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
      speakField('delivery-kyc-otp-invalid', msg, true);
      return;
    }
    setOtpVerifying(true);
    const res = await verifySellerKycOtpOnServer(cleanMobile, cleanOtp);
    setOtpVerifying(false);
    if (!res.ok || !res.otpProofToken) {
      const msg = res.error || 'गलत OTP! कृपया सही 4 अंकों का OTP डालें।';
      setOtpError(msg);
      speakField('delivery-kyc-otp-wrong', msg, true);
      const nextFails = Number(sessionStorage.getItem(`pmm_del_kyc_otp_fails_${cleanMobile}`) || '0') + 1;
      sessionStorage.setItem(`pmm_del_kyc_otp_fails_${cleanMobile}`, String(nextFails));
      if (nextFails >= 3) {
        void dispatchAiSecurityAlert(
          {
            role: 'delivery',
            name: fullName.trim() || 'Delivery Applicant',
            mobile: cleanMobile,
            reason: `डिलीवरी बॉय KYC में लगातार ${nextFails} बार गलत OTP दर्ज`,
            details: `Vehicle: ${vehicleType}`,
            severity: 'high',
            cooldownKey: `del_kyc_otp_${cleanMobile}`,
          },
          storeSettings
        );
      }
      return;
    }
    sessionStorage.removeItem(`pmm_del_kyc_otp_fails_${cleanMobile}`);
    setOtpProofToken(res.otpProofToken);
    setOtpVerifiedMobile(cleanMobile);
    setOtpSentCode('');
    setOtpError('');
    speakField(
      'delivery-kyc-otp-ok',
      'बहुत बढ़िया! आपका मोबाइल नंबर सत्यापित हो गया है। अब अपना वाहन, पता और पिन कोड भरें।',
      false
    );
  };

  const handleProceedToCamera = (e: React.FormEvent) => {
    e.preventDefault();
    setDetailsError('');
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    const cleanPincode = pincode.replace(/\D/g, '').slice(0, 6);
    const cleanPin = pin.replace(/\D/g, '').slice(0, 6);

    if (fullName.trim().length < 2) {
      setDetailsError('कृपया डिलीवरी पार्टनर का पूरा नाम लिखें।');
      return;
    }
    if (cleanMobile.length !== 10 || !isMobileOtpVerified) {
      setDetailsError(
        'कृपया पहले अपने मोबाइल नंबर का 4-अंकों का OTP सत्यापित करें।'
      );
      return;
    }
    if (homeAddress.trim().length < 5 || city.trim().length < 2) {
      setDetailsError('कृपया अपना पूरा पता और शहर/कस्बा लिखें।');
      return;
    }
    if (!/^\d{6}$/.test(cleanPincode)) {
      setDetailsError('कृपया सही 6 अंकों का PIN Code दर्ज करें।');
      return;
    }
    if (cleanPin.length > 0 && !/^\d{4,6}$/.test(cleanPin)) {
      setDetailsError(
        'कृपया 4 से 6 अंकों का Rider Login PIN डालें या खाली छोड़ें।'
      );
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
    vehicleUrl: string,
    lat: number,
    lng: number
  ) => {
    stopCameraStream();
    setStage('verifying');
    setVerifyingStatusText(
      '🤖 स्मार्ट जांच आपकी लाइव सेल्फ़ी, वाहन फ़ोटो, GPS लोकेशन और PIN की अंतिम जाँच कर रहा है...'
    );

    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    const cleanPincode = pincode.replace(/\D/g, '').slice(0, 6);
    const rawPin = pin.replace(/\D/g, '').slice(0, 6);
    const finalLoginPin = /^\d{4,6}$/.test(rawPin)
      ? rawPin
      : String(Math.floor(100000 + Math.random() * 900000));
    setIssuedLoginPin(finalLoginPin);

    const aiVerifyRes = await verifySellerKycAiOnServer({
      role: 'delivery',
      mobile: cleanMobile,
      otpProofToken,
      ownerName: fullName.trim(),
      shopName: `${fullName.trim()} (${vehicleType})`,
      vehicleType,
      shopAddress: homeAddress.trim(),
      city: city.trim(),
      pincode: cleanPincode,
      gpsLat: lat,
      gpsLng: lng,
      liveSelfieDataUrl: selfieUrl,
      liveShopPhotoDataUrl: vehicleUrl,
    });

    if (!aiVerifyRes.ok) {
      setCameraFeedback({
        type: 'error',
        text:
          aiVerifyRes.error ||
          '❌ स्मार्ट जांच पूरा नहीं हो सका, कृपया दोबारा लाइव फ़ोटो लें।',
      });
      setStage('camera_vehicle');
      return;
    }

    if (aiVerifyRes.decision === 'retake_required') {
      const targetStage: KycStage =
        aiVerifyRes.retakeTarget === 'selfie'
          ? 'camera_selfie'
          : 'camera_vehicle';
      const warningText =
        aiVerifyRes.hindiSummary ||
        '❌ साफ़ चेहरा या वाहन फ़ोटो नहीं दिखी, कृपया दोबारा लाइव फ़ोटो लें';
      setCameraFeedback({ type: 'error', text: warningText });
      speakHindiGuide(
        'साफ़ चेहरा या वाहन फ़ोटो नहीं दिखी, कृपया दोबारा लाइव फ़ोटो लें।'
      );
      setStage(targetStage);
      return;
    }

    setVerifyingStatusText(
      aiVerifyRes.decision === 'auto_approved'
        ? '✅ स्मार्ट जांच सफल! आपकी डिलीवरी आईडी तुरंत सक्रिय (Active) की जा रही है...'
        : '⏳ आपका आवेदन सुरक्षित किया जा रहा है और ओनर रिव्यू के लिए भेजा जा रहा है...'
    );

    const regRes = await registerDeliveryKycOnServer({
      fullName: fullName.trim(),
      mobile: cleanMobile,
      otpProofToken,
      aiVerificationToken: aiVerifyRes.aiVerificationToken,
      vehicleType,
      homeAddress: homeAddress.trim(),
      city: city.trim(),
      pincode: cleanPincode,
      gpsLat: lat,
      gpsLng: lng,
      pin: finalLoginPin,
    });

    if (!regRes.ok || !regRes.riderId) {
      setDetailsError(
        regRes.error ||
          'डिलीवरी KYC आवेदन जमा नहीं हो सका। कृपया विवरण व PIN जांचें।'
      );
      setAutoOpenPaused(true);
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
    const appRecord: DeliveryPartnerKycApplication = {
      id: regRes.riderId,
      fullName: fullName.trim(),
      mobile: cleanMobile,
      vehicleType,
      homeAddress: homeAddress.trim(),
      city: city.trim(),
      pincode: cleanPincode,
      gpsLat: lat,
      gpsLng: lng,
      ...(typeof gpsAccuracy === 'number' ? { gpsAccuracy } : {}),
      liveSelfieUrl: selfieUrl,
      liveVehiclePhotoUrl: vehicleUrl,
      status: isAutoActive ? 'active' : 'pending_review',
      aiVerified: isAutoActive,
      aiConfidenceScore:
        regRes.aiConfidenceScore ?? aiVerifyRes.confidenceScore,
      aiSelfieScore:
        regRes.aiSelfieScore ?? aiVerifyRes.selfieScore ?? selfieQualityScore,
      aiVehicleScore:
        regRes.aiVehicleScore ?? aiVerifyRes.shopScore ?? vehicleQualityScore,
      aiDecision: isAutoActive ? 'auto_approved' : 'pending_review',
      aiSummary: regRes.aiSummary ?? aiVerifyRes.hindiSummary,
      aiFlags: regRes.aiFlags ?? aiVerifyRes.flags ?? [],
      submittedAt: nowLabel,
      submittedTimestamp: Date.now(),
    };

    await saveDeliveryKycApplicationToCloud(appRecord);
    onSubmitted?.(appRecord);

    // Dispatch Email (pankaj8077113919@gmail.com) & Telegram (8608376127) Owner Alerts
    void sendNewDeliveryKycOwnerAlerts(appRecord, storeSettings);
    if (Array.isArray(appRecord.aiFlags) && appRecord.aiFlags.length > 0) {
      void dispatchAiSecurityAlert(
        {
          role: 'delivery',
          userId: appRecord.id,
          name: `${appRecord.fullName} (${appRecord.vehicleType})`,
          mobile: appRecord.mobile,
          reason: `नया डिलीवरी बॉय स्मार्ट KYC चेतावनी (${appRecord.aiFlags.join(', ')})`,
          details: appRecord.aiSummary || `Address: ${appRecord.homeAddress}, ${appRecord.city}`,
          severity: 'warning',
          cooldownKey: `del_kyc_flag_${appRecord.id}`,
        },
        storeSettings
      );
    }

    if (isAutoActive && regRes.rider) {
      setAutoActivatedRider({
        ...regRes.rider,
        vehicleType: regRes.rider.vehicleType || vehicleType,
        publicRiders: regRes.publicRiders,
      });
      speakHindiGuide(
        'बधाई हो! ए आई ने आपकी लाइव सेल्फ़ी और वाहन सत्यापित कर दिए हैं। आपकी डिलीवरी आईडी तुरंत चालू हो गई है।'
      );
    } else {
      speakHindiGuide(
        'आपका डिलीवरी के वाई सी आवेदन जमा हो गया है। एडमिन की जाँच के बाद आपकी आईडी चालू हो जाएगी।'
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
        : '🤖 स्मार्ट जांच आपके वाहन / डिलीवरी बैग की लाइव फ़ोटो की जाँच कर रहा है...',
    });

    const inspectRes = await inspectSellerKycFrameOnServer({
      mode: isSelfie ? 'selfie' : 'vehicle',
      imageDataUrl: captured.dataUrl,
      ownerName: fullName.trim(),
      vehicleType,
      clientMetrics: captured.metrics,
    });

    setCameraInspecting(false);

    if (!inspectRes.passed) {
      const errText =
        inspectRes.hindiFeedback ||
        '❌ साफ़ चेहरा या वाहन फ़ोटो नहीं दिखी, कृपया दोबारा लाइव फ़ोटो लें';
      setCameraFeedback({ type: 'error', text: errText });
      speakHindiGuide(
        'साफ़ चेहरा या वाहन फ़ोटो नहीं दिखी, कृपया दोबारा लाइव फ़ोटो लें।'
      );
      return;
    }

    if (isSelfie) {
      setLiveSelfieDataUrl(captured.dataUrl);
      setSelfieQualityScore(inspectRes.qualityScore);
      setCameraFeedback({
        type: 'success',
        text: `✅ लाइव सेल्फ़ी सत्यापित (${inspectRes.qualityScore}%)! अब वाहन की फ़ोटो के लिए बैक कैमरा खुल रहा है...`,
      });
      window.setTimeout(() => {
        setCameraFeedback(null);
        setStage('camera_vehicle');
      }, 850);
    } else {
      setLiveVehiclePhotoDataUrl(captured.dataUrl);
      setVehicleQualityScore(inspectRes.qualityScore);

      if (gpsLat === null || gpsLng === null) {
        setCameraFeedback({
          type: 'error',
          text: '✅ वाहन फ़ोटो सत्यापित हो गई! कृपया नीचे "📍 GPS लोकेशन प्राप्त करें" बटन दबाकर लोकेशन लॉक करें।',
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

  const handleContinueWithCapturedVehicleAndGps = async () => {
    if (!liveSelfieDataUrl || !liveVehiclePhotoDataUrl) return;
    if (gpsLat === null || gpsLng === null) {
      captureGpsAutomatically();
      return;
    }
    await runFinalAiVerificationAndSubmit(
      liveSelfieDataUrl,
      liveVehiclePhotoDataUrl,
      gpsLat,
      gpsLng
    );
  };

  // STAGE 4: VERIFYING SPINNER SCREEN
  if (stage === 'verifying') {
    return (
      <div className="min-h-screen bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#1D4ED8] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl bg-white text-slate-900 shadow-2xl border border-blue-100 p-7 text-center space-y-4">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-blue-50 border-2 border-blue-200 flex items-center justify-center">
            <Bot className="w-9 h-9 text-blue-700 animate-pulse" />
          </div>
          <h2 className="font-display font-extrabold text-xl text-slate-900">
            🤖 ऑटो-सुरक्षा एवं पहचान जाँच जारी है
          </h2>
          <p className="text-sm font-bold text-blue-800 leading-relaxed">
            {verifyingStatusText}
          </p>
          <div className="flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
            <span>लाइव सेल्फ़ी · वाहन फ़ोटो · GPS · OTP सत्यापन</span>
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
      <div className="min-h-screen bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#1D4ED8] flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-md rounded-3xl bg-white text-slate-900 shadow-2xl border border-blue-100 overflow-hidden">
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
                : '⏳ डिलीवरी KYC एडमिन रिव्यू में है'}
            </h1>
            <p className="text-sm font-bold text-white/95 leading-relaxed">
              {isAiActive
                ? 'बधाई हो! ऑटो-सिस्टम ने आपकी लाइव सेल्फ़ी, वाहन फ़ोटो, GPS और OTP को सफलतापूर्वक सत्यापित कर दिया है — आपकी डिलीवरी आईडी तुरंत चालू हो गई है।'
                : 'आपका डिलीवरी KYC आवेदन जमा हो गया है — ओनर की जाँच व मंज़ूरी के बाद आपकी आईडी चालू हो जाएगी।'}
            </p>
          </div>

          <div className="p-6 space-y-4">
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-xs text-slate-700">
              <div className="flex justify-between gap-2">
                <span className="font-bold text-slate-500">डिलीवरी पार्टनर:</span>
                <span className="font-extrabold text-slate-900 text-right">
                  {submittedApp.fullName}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="font-bold text-slate-500">वाहन (Vehicle):</span>
                <span className="font-extrabold text-slate-900 text-right">
                  {submittedApp.vehicleType}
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
                    आपका Rider Login PIN:
                  </span>
                  <span className="font-mono font-black text-blue-900 bg-blue-100 px-2 py-0.5 rounded-md tracking-widest">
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
                  alt="Live Rider Selfie"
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
                  src={submittedApp.liveVehiclePhotoUrl}
                  alt="Live Vehicle Photo"
                  className="w-full h-24 object-cover"
                  loading="lazy"
                  decoding="async"
                />
                <p className="text-[10px] font-bold text-center text-slate-600 py-1">
                  🛵 वाहन ({submittedApp.aiVehicleScore ?? score}%)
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

            {isAiActive && autoActivatedRider && onAutoActivated ? (
              <button
                type="button"
                onClick={() => onAutoActivated(autoActivatedRider)}
                className="w-full min-h-[50px] rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-display font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg cursor-pointer"
              >
                <Truck className="w-5 h-5 text-[#FFE500]" />
                <span>🛵 अभी अपना Delivery Dashboard खोलें</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onBackToLogin}
                className="w-full min-h-[48px] rounded-xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-display font-extrabold text-sm flex items-center justify-center gap-2 shadow-md cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>डिलीवरी लॉगिन पेज पर वापस जाएं</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // STAGE 2 & 3: EMBEDDED AUTO-STARTING LIVE AI CAMERA (FRONT SELFIE -> BACK VEHICLE + AUTO GPS)
  if (stage === 'camera_selfie' || stage === 'camera_vehicle') {
    const isSelfie = stage === 'camera_selfie';
    const lightOk = liveMetrics.brightness >= 42 && liveMetrics.brightness <= 240;
    const sharpOk = liveMetrics.sharpness >= 7;
    const faceOk = !isSelfie || liveMetrics.skinRatio >= 0.05;

    return (
      <div className="min-h-screen bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#1D4ED8] py-4 px-3 sm:px-4 flex flex-col items-center justify-center">
        <div className="w-full max-w-lg rounded-3xl bg-slate-900 text-white shadow-2xl border border-blue-400/40 overflow-hidden">
          <div className="px-4 py-3.5 bg-gradient-to-r from-[#1E3A8A] to-[#1D4ED8] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded-full bg-[#FFE500] text-slate-950 text-[10px] font-black">
                  {isSelfie
                    ? 'STEP 1 / 2 · FRONT CAMERA'
                    : 'STEP 2 / 2 · BACK CAMERA'}
                </span>
                <span className="text-[10px] font-bold text-blue-100">
                  🚫 गैलरी बंद
                </span>
              </div>
              <h2 className="font-display font-extrabold text-sm sm:text-base truncate mt-1">
                {isSelfie
                  ? '📸 राइडर लाइव सेल्फ़ी वेरिफिकेशन'
                  : '🛵 वाहन / डिलीवरी बैग की लाइव फ़ोटो'}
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

          <div className="px-4 py-2.5 bg-blue-950/90 border-b border-blue-800/70 text-center">
            <p className="text-xs sm:text-sm font-extrabold text-[#FFE500] leading-snug">
              {isSelfie
                ? 'कृपया गोले के अंदर अपना चेहरा रखें, स्मार्ट जांच आपकी पहचान जाँच रहा है...'
                : 'अब अपनी बाइक / स्कूटी / ई-रिक्शा या डिलीवरी बैग की साफ़ लाइव फ़ोटो खींचें (GPS अपने आप लॉक हो रहा है)...'}
            </p>
          </div>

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

                {!isSelfie && cameraReady && (
                  <div className="pointer-events-none absolute inset-5 rounded-2xl border-2 border-dashed border-[#FFE500]/90 flex items-end justify-center pb-2">
                    <span className="px-2.5 py-0.5 rounded-md bg-slate-950/75 text-[11px] font-extrabold text-[#FFE500]">
                      🛵 वाहन / डिलीवरी बैग इस बॉक्स में रखें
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
                    <p className="text-[11px] text-blue-200">
                      स्पष्टता, रोशनी और वास्तविकता की जाँच (1-2 सेकंड)
                    </p>
                  </div>
                )}
              </>
            )}
          </div>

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
                      ? '📍 आपकी GPS लोकेशन अपने आप लॉक हो रही है...'
                      : gpsLat !== null && gpsLng !== null
                        ? `✅ GPS लॉक: ${gpsLat.toFixed(5)}, ${gpsLng.toFixed(5)}${typeof gpsAccuracy === 'number' ? ` (±${gpsAccuracy}m)` : ''}`
                        : gpsError || '📍 GPS लोकेशन लॉक करना आवश्यक है'}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={gpsBusy}
                  onClick={captureGpsAutomatically}
                  className="px-2.5 py-1 rounded-lg bg-blue-700 hover:bg-blue-600 text-white text-[11px] font-extrabold cursor-pointer shrink-0"
                >
                  {gpsLat !== null ? 'अपडेट GPS' : '📍 GPS प्राप्त करें'}
                </button>
              </div>
            )}

            {cameraFeedback && (
              <div
                className={`p-3 rounded-xl text-xs font-extrabold flex items-start gap-2 ${
                  cameraFeedback.type === 'error'
                    ? 'bg-red-500/20 border border-red-400 text-red-100'
                    : cameraFeedback.type === 'success'
                      ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-100'
                      : 'bg-blue-500/20 border border-blue-400 text-blue-100'
                }`}
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{cameraFeedback.text}</span>
              </div>
            )}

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
                    : '🛵 वाहन की लाइव फ़ोटो लें और स्मार्ट जांच करें'}
                </span>
              </button>

              {!isSelfie &&
                liveVehiclePhotoDataUrl &&
                gpsLat !== null &&
                gpsLng !== null && (
                  <button
                    type="button"
                    onClick={() => void handleContinueWithCapturedVehicleAndGps()}
                    className="w-full min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      ✅ कैप्चर की गई फ़ोटो व GPS के साथ स्मार्ट जांच पूरा करें
                    </span>
                  </button>
                )}

              {!isSelfie && (
                <button
                  type="button"
                  onClick={() => {
                    setCameraFeedback(null);
                    setStage('camera_selfie');
                  }}
                  className="text-[11px] font-bold text-blue-200 hover:text-white underline text-center cursor-pointer"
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

  // STAGE 1: DELIVERY PARTNER DETAILS + 4-DIGIT OTP + VEHICLE + PIN
  return (
    <div className="min-h-screen bg-gradient-to-br from-[#0F172A] via-[#1E3A8A] to-[#1D4ED8] py-5 px-3 sm:px-4 flex flex-col items-center">
      <div className="w-full max-w-xl rounded-3xl bg-white text-slate-900 shadow-2xl border border-blue-100 overflow-hidden">
        {/* Top Header */}
        <div className="bg-gradient-to-r from-[#1E3A8A] to-[#1D4ED8] px-5 py-5 text-white">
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
            <Truck className="w-6 h-6 text-[#FFE500] shrink-0" />
            <span>नया डिलीवरी पार्टनर रजिस्ट्रेशन (लाइव कैमरा KYC)</span>
          </h1>
          <p className="text-xs text-blue-100 mt-1">
            विवरण व OTP भरते ही लाइव कैमरा अपने आप खुलेगा — लाइव सेल्फ़ी व वाहन
            की फ़ोटो पास होते ही आपकी डिलीवरी आईडी तुरंत चालू हो जाएगी!
          </p>
        </div>

        {/* Privacy Notice + Quick Hindi Audio Intro */}
        <div className="mx-5 mt-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-start gap-2 flex-1 min-w-[200px]">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>
              कोई आधार, पैन या ड्राइविंग लाइसेंस नंबर नहीं लगता। गैलरी अपलोड बंद है —
              केवल लाइव सेल्फ़ी, वाहन फ़ोटो, OTP और GPS से 60 सेकंड में ऑटो-वेरिफिकेशन।
            </span>
          </div>
          <FieldVoiceButton
            fieldKey="delivery-kyc-intro"
            tone="blue"
            label="पूरा निर्देश सुनें"
            text="नमस्ते डिलीवरी पार्टनर भाई! यहाँ कोई आधार, पैन या ड्राइविंग लाइसेंस नहीं लगता। बस अपना नाम, मोबाइल ओ टी पी, वाहन और पता लिखें, फिर लाइव कैमरे से अपनी सेल्फ़ी और वाहन की फ़ोटो लें। ए आई आपकी डिलीवरी आईडी तुरंत चालू कर देगा।"
          />
        </div>

        <form onSubmit={handleProceedToCamera} className="p-5 space-y-5">
          {detailsError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              <span>{detailsError}</span>
            </div>
          )}

          {/* 1. Rider Name & Mobile OTP */}
          <div className="space-y-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
            <p className="text-xs font-black uppercase tracking-wider text-blue-900">
              1. आपका नाम और 4-अंकों का मोबाइल OTP
            </p>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  👤 पूरा नाम (Delivery Partner Full Name) *
                </label>
                <FieldVoiceButton
                  fieldKey="delivery-kyc-fullName"
                  tone="blue"
                  text="इस बॉक्स में अपना पूरा नाम लिखें, जैसे राहुल कुमार।"
                />
              </div>
              <div className="relative">
                <User className="w-4 h-4 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  value={fullName}
                  onFocus={() =>
                    speakField(
                      'delivery-kyc-fullName',
                      'इस बॉक्स में अपना पूरा नाम लिखें।'
                    )
                  }
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="उदा. राहुल कुमार"
                  className="w-full h-11 pl-9 pr-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  📱 मोबाइल नंबर (10 Digits — OTP वेरिफिकेशन) *
                </label>
                <FieldVoiceButton
                  fieldKey="delivery-kyc-mobile"
                  tone="blue"
                  text="यहाँ अपना 10 अंकों का मोबाइल नंबर लिखें और पास वाले 4 अंक ओ टी पी भेजें बटन दबाएं।"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Phone className="w-4 h-4 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={mobile}
                    onFocus={() =>
                      speakField(
                        'delivery-kyc-mobile',
                        'यहाँ अपना 10 अंकों का मोबाइल नंबर डालें, फिर ओ टी पी भेजें बटन दबाएं।'
                      )
                    }
                    onChange={(e) => {
                      const next = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setMobile(next);
                      setOtpError('');
                      if (next !== otpVerifiedMobile) {
                        setOtpProofToken('');
                        setOtpVerifiedMobile('');
                        setOtpSentCode('');
                      }
                    }}
                    placeholder="10 अंकों का मोबाइल नंबर"
                    className="w-full h-11 pl-9 pr-3 rounded-xl bg-white border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <button
                  type="button"
                  disabled={otpSending || mobile.length !== 10}
                  onClick={() => void handleSendOtp()}
                  className="min-h-[44px] px-4 rounded-xl bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {otpSending ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  <span>{otpSentCode ? 'दोबारा OTP भेजें' : '4-अंक OTP भेजें'}</span>
                </button>
              </div>

              {otpError && (
                <p className="mt-1.5 text-xs font-bold text-red-700">
                  ⚠️ {otpError}
                </p>
              )}

              {isMobileOtpVerified && (
                <div className="mt-2 p-2.5 rounded-xl bg-emerald-100 border border-emerald-300 text-emerald-900 text-xs font-extrabold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>✅ मोबाइल नंबर (+91 {otpVerifiedMobile}) OTP से सत्यापित!</span>
                </div>
              )}

              {!isMobileOtpVerified && otpSentCode && (
                <div className="mt-2.5 p-3 rounded-xl bg-emerald-50 border-2 border-emerald-400 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-emerald-900">
                      🔐 आपका 4-अंकों का सत्यापन OTP:
                    </span>
                    <div className="flex items-center gap-2">
                      <FieldVoiceButton
                        fieldKey="delivery-kyc-otp-box"
                        tone="blue"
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
                          'delivery-kyc-otp-input',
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
            </div>
          </div>

          {/* 2. Vehicle Type & Address */}
          <div className="space-y-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-black uppercase tracking-wider text-blue-900 flex items-center gap-1.5">
                <Bike className="w-4 h-4" />
                <span>2. डिलीवरी वाहन और पूरा पता</span>
              </p>
              <FieldVoiceButton
                fieldKey="delivery-kyc-vehicle"
                tone="blue"
                text="यहाँ चुनें कि आप डिलीवरी किस वाहन से करेंगे, जैसे बाइक, ई रिक्शा, साइकिल या पैदल।"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {VEHICLE_OPTIONS.map((opt) => {
                const selected = vehicleType === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      setVehicleType(opt.value);
                      speakField('delivery-kyc-vehicle-pick', opt.voice, true);
                    }}
                    className={`min-h-[42px] px-3 py-2 rounded-xl border text-xs font-extrabold text-left transition cursor-pointer ${
                      selected
                        ? 'bg-blue-700 border-blue-700 text-white shadow-xs'
                        : 'bg-white border-slate-300 text-slate-800 hover:bg-blue-50'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-xs font-extrabold text-slate-700">
                  📍 पूरा पता / मोहल्ला (Full Home Address / Area) *
                </label>
                <FieldVoiceButton
                  fieldKey="delivery-kyc-address"
                  tone="blue"
                  text="यहाँ अपने घर या रहने की जगह का पूरा पता और नज़दीकी पहचान लिखें।"
                />
              </div>
              <textarea
                rows={2}
                required
                value={homeAddress}
                onFocus={() =>
                  speakField(
                    'delivery-kyc-address',
                    'यहाँ अपने घर का पूरा पता, मोहल्ला और नज़दीकी पहचान लिखें।'
                  )
                }
                onChange={(e) => setHomeAddress(e.target.value)}
                placeholder="उदा. Ward 12, Nadrai Gate, Kasganj"
                className="w-full p-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-extrabold text-slate-700">
                    🏙️ शहर / कस्बा (City / Town) *
                  </label>
                  <FieldVoiceButton
                    fieldKey="delivery-kyc-city"
                    tone="blue"
                    text="यहाँ अपने शहर या कस्बे का नाम लिखें, जैसे कासगंज।"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={city}
                  onFocus={() =>
                    speakField(
                      'delivery-kyc-city',
                      'यहाँ अपने शहर या कस्बे का नाम लिखें।'
                    )
                  }
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Kasganj"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="block text-xs font-extrabold text-slate-700">
                    📮 6-अंकों का पिनकोड (PIN Code) *
                  </label>
                  <FieldVoiceButton
                    fieldKey="delivery-kyc-pincode"
                    tone="blue"
                    text="यहाँ अपने इलाके का 6 अंकों का पिन कोड लिखें, जैसे 2 0 7 1 2 3।"
                  />
                </div>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={pincode}
                  onFocus={() =>
                    speakField(
                      'delivery-kyc-pincode',
                      'यहाँ अपने क्षेत्र का 6 अंकों का पिन कोड डालें।'
                    )
                  }
                  onChange={(e) =>
                    setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="207123"
                  className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>
          </div>

          {/* 3. Rider Login PIN */}
          <div className="space-y-2.5 p-4 rounded-2xl bg-slate-50 border border-slate-200">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-black uppercase tracking-wider text-blue-900">
                3. Rider Login PIN (वैकल्पिक — खाली छोड़ने पर ऑटो-PIN बनेगा)
              </p>
              <FieldVoiceButton
                fieldKey="delivery-kyc-pin"
                tone="blue"
                text="यहाँ अपनी पसंद का 4 से 6 अंकों का गुप्त लॉगिन पिन बनाएं, या खाली छोड़ दें तो नया पिन अपने आप बन जाएगा।"
              />
            </div>
            <div>
              <label className="block text-xs font-extrabold text-slate-700 mb-1">
                🔐 पसंद का 4 से 6 अंकों का PIN सेट करें (Optional)
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-blue-600 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={6}
                  value={pin}
                  onFocus={() =>
                    speakField(
                      'delivery-kyc-pin',
                      'यहाँ अपनी पसंद का 4 से 6 अंकों का लॉगिन पिन डालें, या खाली छोड़ें।'
                    )
                  }
                  onChange={(e) =>
                    setPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="उदा. 778899 (या खाली छोड़ें)"
                  className="w-full h-11 pl-9 pr-3 rounded-xl bg-white border border-slate-300 font-mono font-black text-base tracking-[0.25em] text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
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
                'delivery-kyc-submit',
                'सभी विवरण पूरे होने के बाद लाइव ए आई कैमरा वेरिफिकेशन शुरू करने के लिए यह बटन दबाएं।'
              )
            }
            className="w-full min-h-[52px] rounded-2xl bg-[#1D4ED8] hover:bg-[#1E40AF] text-white font-display font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg cursor-pointer"
          >
            <Camera className="w-5 h-5 text-[#FFE500]" />
            <span>🤖 लाइव कैमरा वेरिफिकेशन शुरू करें (Auto-Open Camera)</span>
          </button>
        </form>
      </div>
    </div>
  );
};
