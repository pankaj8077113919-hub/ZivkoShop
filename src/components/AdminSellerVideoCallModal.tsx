import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  MessageCircle,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  ShieldCheck,
  Store,
  Video,
  VideoOff,
  Volume1,
  Volume2,
  X,
} from 'lucide-react';
import { StoreSettings } from '../types';
import {
  acknowledgeIncomingCallRinging,
  ActiveCallDoc,
  ActiveWebRtcSession,
  answerIncomingVideoCall,
  declineIncomingVoiceCall,
  normalizeMobileLast10,
  startCallToneLoop,
  startOutgoingVideoCall,
  VoiceCallStatus,
} from '../utils/webrtcCallService';
import { TestRingtoneButton } from './TestRingtoneButton';

interface OutgoingSellerVideoProps {
  mode: 'outgoing';
  sellerId: string;
  sellerShopName: string;
  sellerOwnerName: string;
  sellerMobile: string;
  sellerIsOnline?: boolean;
  storeSettings: StoreSettings;
  onClose: () => void;
}

interface IncomingSellerVideoProps {
  mode: 'incoming';
  incomingCall: ActiveCallDoc;
  storeSettings: StoreSettings;
  autoAnswer?: boolean;
  onAnswered?: () => void;
  onClose: () => void;
}

export type AdminSellerVideoCallModalProps =
  | OutgoingSellerVideoProps
  | IncomingSellerVideoProps;

function formatTimer(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const AdminSellerVideoCallModal: React.FC<
  AdminSellerVideoCallModalProps
> = (props) => {
  const { storeSettings, onClose } = props;
  const brandName = storeSettings.shopName?.trim() || 'ZivkoShop';

  const displayTargetTitle =
    props.mode === 'outgoing'
      ? `🏪 ${props.sellerShopName}`
      : `${props.incomingCall.callerBrandName?.trim() || brandName} — एडमिन वीडियो कॉल`;

  const displaySubtitle =
    props.mode === 'outgoing'
      ? `दुकानदार: ${props.sellerOwnerName}`
      : `${props.incomingCall.targetShopName || 'Partner Shop'} · लाइव वीडियो मीटिंग`;

  const [status, setStatus] = useState<VoiceCallStatus>(
    props.mode === 'outgoing' ? 'connecting' : 'ringing'
  );
  const [statusNote, setStatusNote] = useState<string>(
    props.mode === 'outgoing'
      ? '📡 लाइव वीडियो कॉल जुड़ रही है...'
      : `${brandName} एडमिन की तरफ़ से लाइव वीडियो कॉल आ रही है...`
  );
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [switchingCamera, setSwitchingCamera] = useState(false);
  const [cameraSwitchNote, setCameraSwitchNote] = useState('');
  const [hasRemoteVideo, setHasRemoteVideo] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [offlineFallbackVisible, setOfflineFallbackVisible] = useState<boolean>(
    props.mode === 'outgoing' && props.sellerIsOnline === false
  );

  const sessionRef = useRef<ActiveWebRtcSession | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const toneStopRef = useRef<(() => void) | null>(null);
  const autoCloseTimerRef = useRef<number | null>(null);
  const startedOutgoingRef = useRef(false);
  const answerHandshakeRef = useRef(false);
  const autoAnsweredRef = useRef(false);

  const sellerMobile10 =
    props.mode === 'outgoing' ? normalizeMobileLast10(props.sellerMobile) : '';
  const directTelHref = sellerMobile10 ? `tel:+91${sellerMobile10}` : '';
  const whatsappHref = sellerMobile10
    ? `https://wa.me/91${sellerMobile10}?text=${encodeURIComponent(
        `नमस्ते ${props.mode === 'outgoing' ? props.sellerOwnerName : ''} जी (${
          props.mode === 'outgoing' ? props.sellerShopName : ''
        }), ${brandName} की तरफ़ से आपसे प्रोडक्ट/ऑर्डर के बारे में वीडियो कॉल पर बात करनी है।`
      )}`
    : '';

  const stopTone = () => {
    if (toneStopRef.current) {
      toneStopRef.current();
      toneStopRef.current = null;
    }
  };

  const attachLocalStream = useCallback((stream: MediaStream) => {
    localStreamRef.current = stream;
    const videoEl = localVideoRef.current;
    if (videoEl) {
      videoEl.srcObject = stream;
      void videoEl.play().catch(() => {});
    }
  }, []);

  const attachRemoteStream = useCallback(
    (stream: MediaStream) => {
      remoteStreamRef.current = stream;
      setHasRemoteVideo(stream.getVideoTracks().length > 0);
      const videoEl = remoteVideoRef.current;
      if (videoEl) {
        videoEl.srcObject = stream;
        videoEl.muted = false;
        videoEl.volume = isSpeakerOn ? 1.0 : 0.4;
        void videoEl.play().catch(() => {});
      }
    },
    [isSpeakerOn]
  );

  // Sync speaker volume to remote video element
  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.volume = isSpeakerOn ? 1.0 : 0.4;
    }
  }, [isSpeakerOn]);

  // Re-attach streams if video elements mount after stream arrives
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      void localVideoRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
      remoteVideoRef.current.volume = isSpeakerOn ? 1.0 : 0.4;
      void remoteVideoRef.current.play().catch(() => {});
    }
  }, [status, isSpeakerOn]);

  // Live timer once connected
  useEffect(() => {
    if (status !== 'connected') return;
    setElapsedSeconds(0);
    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [status]);

  // Show helpful offline/unanswered fallback alert on Admin screen after 7s if still not ringing/connected
  useEffect(() => {
    if (props.mode !== 'outgoing') return;
    if (status === 'connected' || status === 'ringing') {
      if (status === 'connected') setOfflineFallbackVisible(false);
      return;
    }
    if (status === 'failed' || status === 'declined') {
      setOfflineFallbackVisible(true);
      return;
    }
    const timer = window.setTimeout(() => {
      if (!answerHandshakeRef.current) {
        setOfflineFallbackVisible(true);
      }
    }, 7000);
    return () => window.clearTimeout(timer);
  }, [props.mode, status]);

  // Ringback tone (Admin outgoing) and incoming ringtone (Seller incoming)
  const isOutgoingRingbackActive =
    props.mode === 'outgoing' &&
    (status === 'connecting' || status === 'ringing') &&
    !answerHandshakeRef.current;

  const incomingSessionKey =
    props.mode === 'incoming' ? props.incomingCall.callSessionId : '';
  const isIncomingAutoAnswer =
    props.mode === 'incoming' ? Boolean(props.autoAnswer) : false;

  useEffect(() => {
    let vibrateTimer: number | null = null;
    if (props.mode === 'outgoing') {
      if (isOutgoingRingbackActive) {
        stopTone();
        toneStopRef.current = startCallToneLoop('outgoing');
      } else {
        stopTone();
      }
    } else {
      if (status === 'ringing' && !isIncomingAutoAnswer) {
        void acknowledgeIncomingCallRinging(props.incomingCall);
        stopTone();
        toneStopRef.current = startCallToneLoop('incoming');
        const triggerVibe = () => {
          try {
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
              navigator.vibrate([800, 400, 800, 400]);
            }
          } catch {
            // Ignore
          }
        };
        triggerVibe();
        vibrateTimer = window.setInterval(triggerVibe, 2500);
      } else {
        stopTone();
      }
    }

    return () => {
      stopTone();
      if (vibrateTimer !== null) window.clearInterval(vibrateTimer);
      if (props.mode === 'incoming') {
        try {
          if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            navigator.vibrate(0);
          }
        } catch {
          // Ignore
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    props.mode,
    status,
    isOutgoingRingbackActive,
    incomingSessionKey,
    isIncomingAutoAnswer,
  ]);

  // Start outgoing video call immediately when Admin opens modal
  useEffect(() => {
    if (props.mode !== 'outgoing') return;
    if (startedOutgoingRef.current) return;
    startedOutgoingRef.current = true;

    let cancelled = false;
    void startOutgoingVideoCall({
      sellerId: props.sellerId,
      sellerShopName: props.sellerShopName,
      sellerOwnerName: props.sellerOwnerName,
      brandName,
      initialFacingMode: 'user',
      handlers: {
        onStatusChange: (nextStatus, msg) => {
          if (cancelled) return;
          if (
            (nextStatus === 'connecting' && msg === 'लाइव वीडियो जुड़ रहा है...') ||
            nextStatus === 'connected'
          ) {
            answerHandshakeRef.current = true;
          }
          setStatus(nextStatus);
          if (msg) setStatusNote(msg);
          if (nextStatus === 'failed' || nextStatus === 'declined') {
            setOfflineFallbackVisible(true);
          }
          if (nextStatus === 'ended') {
            autoCloseTimerRef.current = window.setTimeout(() => {
              onClose();
            }, 1200);
          }
        },
        onLocalStream: (stream) => {
          if (!cancelled) attachLocalStream(stream);
        },
        onRemoteStream: (stream) => {
          if (!cancelled) attachRemoteStream(stream);
        },
      },
    }).then((session) => {
      if (cancelled) {
        session.cleanupOnly();
      } else {
        sessionRef.current = session;
      }
    });

    return () => {
      cancelled = true;
      stopTone();
      if (autoCloseTimerRef.current !== null) {
        window.clearTimeout(autoCloseTimerRef.current);
      }
      if (sessionRef.current) {
        void sessionRef.current.endCall('ended');
        sessionRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cleanup for incoming video call unmount
  useEffect(() => {
    if (props.mode !== 'incoming') return;
    return () => {
      stopTone();
      if (autoCloseTimerRef.current !== null) {
        window.clearTimeout(autoCloseTimerRef.current);
      }
      sessionRef.current?.cleanupOnly();
      sessionRef.current = null;
    };
  }, [props.mode]);

  const handleAnswerIncoming = useCallback(async () => {
    if (props.mode !== 'incoming') return;
    props.onAnswered?.();
    stopTone();
    setStatus('connecting');
    setStatusNote('लाइव वीडियो कॉल जुड़ रही है...');
    const session = await answerIncomingVideoCall({
      callDoc: props.incomingCall,
      initialFacingMode: 'user',
      handlers: {
        onStatusChange: (nextStatus, msg) => {
          setStatus(nextStatus);
          if (msg) setStatusNote(msg);
          if (nextStatus === 'ended') {
            autoCloseTimerRef.current = window.setTimeout(() => {
              onClose();
            }, 1200);
          }
        },
        onLocalStream: (stream) => attachLocalStream(stream),
        onRemoteStream: (stream) => attachRemoteStream(stream),
      },
    });
    sessionRef.current = session;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.mode, attachLocalStream, attachRemoteStream]);

  useEffect(() => {
    if (props.mode !== 'incoming' || !props.autoAnswer) return;
    if (autoAnsweredRef.current) return;
    autoAnsweredRef.current = true;
    void handleAnswerIncoming();
  }, [
    props.mode,
    props.mode === 'incoming' ? props.autoAnswer : false,
    handleAnswerIncoming,
  ]);

  const handleDeclineIncoming = async () => {
    if (props.mode !== 'incoming') return;
    stopTone();
    await declineIncomingVoiceCall(props.incomingCall);
    onClose();
  };

  const handleEndCall = async () => {
    stopTone();
    if (sessionRef.current) {
      const s = sessionRef.current;
      sessionRef.current = null;
      await s.endCall('ended');
    } else if (props.mode === 'incoming') {
      await declineIncomingVoiceCall(props.incomingCall);
    }
    onClose();
  };

  const handleToggleMute = () => {
    setIsMuted((prev) => {
      const next = !prev;
      sessionRef.current?.setMuted(next);
      return next;
    });
  };

  const handleToggleVideo = () => {
    setIsVideoOff((prev) => {
      const nextOff = !prev;
      sessionRef.current?.setVideoEnabled?.(!nextOff);
      return nextOff;
    });
  };

  const handleSwitchCamera = async () => {
    if (!sessionRef.current?.switchCamera || switchingCamera) return;
    setSwitchingCamera(true);
    setCameraSwitchNote('');
    try {
      const nextFacing = await sessionRef.current.switchCamera();
      setFacingMode(nextFacing);
      setCameraSwitchNote(
        nextFacing === 'environment'
          ? '📷 बैक कैमरा चालू (दुकान और सामान दिखाने के लिए)'
          : '🤳 फ्रंट कैमरा चालू'
      );
      window.setTimeout(() => setCameraSwitchNote(''), 2600);
    } catch {
      setCameraSwitchNote('⚠️ इस डिवाइस पर दूसरा कैमरा उपलब्ध नहीं है।');
    } finally {
      setSwitchingCamera(false);
    }
  };

  const isRecipientRingingScreen =
    props.mode === 'incoming' && status === 'ringing';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Live Video Call — ${displayTargetTitle}`}
      className="fixed inset-0 z-[135] bg-slate-950 text-white flex flex-col overflow-hidden"
    >
      {/* Full-Screen Remote Video Stage */}
      <div className="relative flex-1 bg-gradient-to-b from-[#041820] via-[#0B2D39] to-slate-950 flex items-center justify-center overflow-hidden">
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className={`w-full h-full object-cover transition-opacity duration-300 ${
            status === 'connected' && hasRemoteVideo ? 'opacity-100' : 'opacity-0'
          }`}
        />

        {/* Connecting / Ringing Center Overlay when remote video not visible yet */}
        {(status !== 'connected' || !hasRemoteVideo) && (
          <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-5 space-y-4">
            <div className="relative flex items-center justify-center">
              {(status === 'ringing' || status === 'connecting') && (
                <>
                  <span className="absolute w-36 h-36 rounded-full bg-emerald-400/25 animate-ping" />
                  <span className="absolute w-28 h-28 rounded-full bg-teal-400/25 animate-pulse" />
                </>
              )}
              <div className="relative w-24 h-24 rounded-full bg-gradient-to-br from-teal-500 via-emerald-500 to-teal-700 p-1 shadow-2xl">
                <div className="w-full h-full rounded-full bg-slate-900 flex items-center justify-center">
                  <Store className="w-11 h-11 text-[#FFE500]" />
                </div>
                <span className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-emerald-500 text-white border-2 border-slate-950 flex items-center justify-center">
                  <Video className="w-4 h-4" />
                </span>
              </div>
            </div>

            <div className="space-y-1.5 max-w-md">
              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                <h2 className="font-display font-black text-xl sm:text-2xl text-white">
                  {displayTargetTitle}
                </h2>
                <BadgeCheck className="w-5 h-5 text-emerald-400 shrink-0" />
              </div>
              <p className="text-xs sm:text-sm font-bold text-teal-200">
                {displaySubtitle}
              </p>
              <p className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/20 text-xs font-extrabold text-[#FFE500] mt-1">
                <span>
                  {status === 'connected'
                    ? '✅ लाइव वीडियो चालू — कैमरा लोड हो रहा है'
                    : statusNote}
                </span>
              </p>
            </div>

            {status !== 'connected' && <TestRingtoneButton tone="dark" />}
          </div>
        )}

        {/* Top Header Bar */}
        <div className="absolute top-0 inset-x-0 p-3 sm:p-4 bg-gradient-to-b from-black/80 via-black/45 to-transparent flex items-start justify-between gap-3 pointer-events-none">
          <div className="min-w-0 space-y-1">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/25 border border-emerald-400/40 text-emerald-200 text-[11px] font-extrabold backdrop-blur-sm">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
              <span>📹 Admin ↔ Seller लाइव वीडियो कॉल</span>
            </div>
            <p className="font-display font-extrabold text-sm sm:text-base text-white truncate drop-shadow">
              {displayTargetTitle}
            </p>
            {status === 'connected' && (
              <p className="font-mono text-xs font-black text-[#FFE500] tabular-nums drop-shadow">
                ● LIVE {formatTimer(elapsedSeconds)}
              </p>
            )}
          </div>

          {/* Local Camera Picture-in-Picture (PiP) */}
          <div className="pointer-events-auto relative w-24 h-34 sm:w-28 sm:h-40 rounded-2xl overflow-hidden bg-slate-900 border-2 border-white/40 shadow-2xl shrink-0">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`w-full h-full object-cover ${
                facingMode === 'user' ? '-scale-x-100' : ''
              } ${isVideoOff ? 'opacity-20' : 'opacity-100'}`}
            />
            {isVideoOff && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-[10px] font-bold text-slate-200 bg-slate-900/80">
                <VideoOff className="w-5 h-5 text-red-400 mb-1" />
                <span>Video Off</span>
              </div>
            )}
            <span className="absolute bottom-1 left-1 right-1 text-center px-1 py-0.5 rounded bg-black/65 text-[9px] font-extrabold text-[#FFE500] truncate">
              {facingMode === 'environment' ? '📷 बैक कैमरा' : '🤳 फ्रंट कैमरा'}
            </span>
          </div>
        </div>

        {/* Camera Switch Feedback Pill */}
        {cameraSwitchNote && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 px-3.5 py-1.5 rounded-full bg-black/80 border border-teal-400/50 text-[#FFE500] text-xs font-extrabold shadow-lg whitespace-nowrap">
            {cameraSwitchNote}
          </div>
        )}

        {/* Helpful Offline / Unanswered Alert + 1-Tap WhatsApp / Direct Call Fallback (Admin Outgoing) */}
        {props.mode === 'outgoing' &&
          offlineFallbackVisible &&
          status !== 'connected' &&
          (whatsappHref || directTelHref) && (
            <div className="absolute bottom-3 inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-md p-3.5 rounded-2xl bg-slate-900/95 border-2 border-amber-400 shadow-2xl space-y-2.5 backdrop-blur-md">
              <div className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-amber-300">
                    {props.sellerIsOnline === false
                      ? '⚠️ दुकानदार अभी Seller App पर ऑनलाइन नहीं दिख रहे हैं (Offline)'
                      : '⏳ दुकानदार ने अभी ऐप पर वीडियो कॉल नहीं उठाई है'}
                  </p>
                  <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">
                    आप तुरंत बात करने के लिए नीचे 1-टैप WhatsApp या Direct Call का उपयोग कर सकते हैं:
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {whatsappHref && (
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[42px] px-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow cursor-pointer"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>WhatsApp / बात करें</span>
                  </a>
                )}
                {directTelHref && (
                  <a
                    href={directTelHref}
                    className="min-h-[42px] px-3 rounded-xl bg-[#FFE500] hover:bg-yellow-300 text-slate-950 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow cursor-pointer"
                  >
                    <PhoneCall className="w-4 h-4 shrink-0" />
                    <span>Direct Call पर बात करें</span>
                  </a>
                )}
              </div>
            </div>
          )}
      </div>

      {/* Bottom Video Call Controls */}
      <div className="bg-slate-950/95 border-t border-white/10 px-4 py-4 pb-6 space-y-3">
        {isRecipientRingingScreen ? (
          <div className="max-w-md mx-auto grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => void handleDeclineIncoming()}
              className="min-h-[58px] px-4 rounded-2xl bg-red-600 hover:bg-red-700 text-white font-display font-extrabold text-sm flex flex-col items-center justify-center gap-1 shadow-xl cursor-pointer"
            >
              <X className="w-5 h-5" />
              <span>❌ काटें (Decline)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleAnswerIncoming()}
              className="min-h-[58px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white font-display font-extrabold text-sm flex flex-col items-center justify-center gap-1 shadow-xl ring-4 ring-emerald-400/30 cursor-pointer"
            >
              <Video className="w-5 h-5 animate-bounce" />
              <span>📹 वीडियो कॉल उठाएँ</span>
            </button>
          </div>
        ) : (
          <div className="max-w-lg mx-auto space-y-2.5">
            {/* Prominent Switch Front/Back Camera Button for Showing Shop & Items Clearly */}
            <button
              type="button"
              disabled={switchingCamera || !sessionRef.current?.switchCamera}
              onClick={() => void handleSwitchCamera()}
              className="w-full min-h-[46px] px-4 rounded-2xl bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50 text-white font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg border border-teal-300/35 cursor-pointer touch-manipulation"
            >
              <RefreshCw
                className={`w-4 h-4 ${switchingCamera ? 'animate-spin' : ''}`}
              />
              <span>
                🔄 कैमरा बदलें (Switch Front/Back Camera —{' '}
                {facingMode === 'user' ? 'अभी फ्रंट' : 'अभी बैक'})
              </span>
            </button>

            <div className="grid grid-cols-4 gap-2">
              <button
                type="button"
                onClick={handleToggleMute}
                className={`min-h-[58px] rounded-2xl border flex flex-col items-center justify-center gap-1 text-[11px] font-extrabold cursor-pointer touch-manipulation ${
                  isMuted
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-white/10 hover:bg-white/20 text-white border-white/15'
                }`}
              >
                {isMuted ? (
                  <MicOff className="w-5 h-5" />
                ) : (
                  <Mic className="w-5 h-5" />
                )}
                <span>{isMuted ? 'Muted' : 'Mic'}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleVideo}
                className={`min-h-[58px] rounded-2xl border flex flex-col items-center justify-center gap-1 text-[11px] font-extrabold cursor-pointer touch-manipulation ${
                  isVideoOff
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-white/10 hover:bg-white/20 text-white border-white/15'
                }`}
              >
                {isVideoOff ? (
                  <VideoOff className="w-5 h-5" />
                ) : (
                  <Video className="w-5 h-5" />
                )}
                <span>{isVideoOff ? 'Cam Off' : 'Video On'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsSpeakerOn((prev) => !prev)}
                className={`min-h-[58px] rounded-2xl border flex flex-col items-center justify-center gap-1 text-[11px] font-extrabold cursor-pointer touch-manipulation ${
                  isSpeakerOn
                    ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50'
                    : 'bg-white/10 hover:bg-white/20 text-white border-white/15'
                }`}
              >
                {isSpeakerOn ? (
                  <Volume2 className="w-5 h-5" />
                ) : (
                  <Volume1 className="w-5 h-5" />
                )}
                <span>{isSpeakerOn ? 'Speaker' : 'Low Vol'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleEndCall()}
                className="min-h-[58px] rounded-2xl bg-red-600 hover:bg-red-700 active:scale-95 text-white flex flex-col items-center justify-center gap-1 text-[11px] font-extrabold shadow-xl ring-2 ring-red-400/40 cursor-pointer touch-manipulation"
              >
                <PhoneOff className="w-5 h-5" />
                <span>End Call</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
