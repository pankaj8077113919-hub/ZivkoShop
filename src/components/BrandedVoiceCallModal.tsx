import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneOff,
  Radio,
  ShieldCheck,
  Store,
  Volume1,
  Volume2,
  X,
} from 'lucide-react';
import { StoreOrder, StoreSettings } from '../types';
import {
  acknowledgeIncomingCallRinging,
  ActiveCallDoc,
  ActiveWebRtcSession,
  answerIncomingVoiceCall,
  declineIncomingVoiceCall,
  normalizeMobileLast10,
  startCallToneLoop,
  startOutgoingVoiceCall,
  VoiceCallerRole,
  VoiceCallStatus,
} from '../utils/webrtcCallService';
import { TestRingtoneButton } from './TestRingtoneButton';

interface OutgoingCallProps {
  mode: 'outgoing';
  callerRole: VoiceCallerRole;
  order: StoreOrder;
  storeSettings: StoreSettings;
  targetRole?: 'customer' | 'delivery' | 'seller';
  targetRiderId?: string;
  targetSellerId?: string;
  callerShopName?: string;
  calleeDisplayName?: string;
  fallbackPhone?: string;
  ringTimeoutSeconds?: number;
  onClose: () => void;
}

interface IncomingCallProps {
  mode: 'incoming';
  incomingCall: ActiveCallDoc;
  storeSettings: StoreSettings;
  autoAnswer?: boolean;
  onAnswered?: () => void;
  onClose: () => void;
}

export type BrandedVoiceCallModalProps = OutgoingCallProps | IncomingCallProps;

function formatTimer(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function getBrandedCallTitle(
  brandName: string,
  callerRole: VoiceCallerRole,
  targetRole?: 'customer' | 'delivery' | 'seller'
): string {
  if (
    callerRole === 'delivery' ||
    callerRole === 'customer' ||
    targetRole === 'delivery'
  ) {
    return `${brandName} — डिलीवरी कॉल`;
  }
  if (callerRole === 'seller' || targetRole === 'seller') {
    return `${brandName} — सेलर कॉल`;
  }
  return `${brandName} — स्टोर कॉल`;
}

export const BrandedVoiceCallModal: React.FC<BrandedVoiceCallModalProps> = (
  props
) => {
  const { storeSettings, onClose } = props;
  const brandName = storeSettings.shopName?.trim() || 'ZivkoShop';
  const orderId =
    props.mode === 'outgoing' ? props.order.orderId : props.incomingCall.orderId;
  const ringLimit =
    props.mode === 'outgoing' ? Math.max(4, props.ringTimeoutSeconds ?? 8) : 8;

  const callHeaderTitle =
    props.mode === 'outgoing'
      ? getBrandedCallTitle(
          brandName,
          props.callerRole,
          props.targetRole || (props.callerRole === 'customer' ? 'delivery' : 'customer')
        )
      : getBrandedCallTitle(
          props.incomingCall.callerBrandName?.trim() || brandName,
          props.incomingCall.callerRole,
          props.incomingCall.targetRole
        );

  const [status, setStatus] = useState<VoiceCallStatus>(
    props.mode === 'outgoing' ? 'connecting' : 'ringing'
  );
  const [statusNote, setStatusNote] = useState<string>(
    props.mode === 'outgoing'
      ? '📡 कॉल जुड़ रही है (Connecting...)'
      : `${brandName} की तरफ़ से कॉल आ रही है...`
  );
  const [isMuted, setIsMuted] = useState(false);
  const [isSpeakerOn, setIsSpeakerOn] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [ringSecondsLeft, setRingSecondsLeft] = useState<number>(ringLimit);
  const [autoFallbackTriggered, setAutoFallbackTriggered] = useState(false);

  const sessionRef = useRef<ActiveWebRtcSession | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const toneStopRef = useRef<(() => void) | null>(null);
  const autoCloseTimerRef = useRef<number | null>(null);
  const startedOutgoingRef = useRef(false);
  const autoFallbackFiredRef = useRef(false);
  const answerHandshakeRef = useRef(false);

  const simPhoneDigits =
    props.mode === 'outgoing'
      ? normalizeMobileLast10(
          props.fallbackPhone ||
            (props.callerRole === 'customer'
              ? props.order.deliveredByRiderMobile ||
                storeSettings.deliverySupportNumber ||
                storeSettings.ownerCallNumber ||
                storeSettings.supportPhone ||
                storeSettings.whatsappNumber ||
                '8077113919'
              : props.order.customerMobile)
        )
      : '';

  const simTelHref = simPhoneDigits ? `tel:+91${simPhoneDigits}` : '';

  const stopTone = () => {
    if (toneStopRef.current) {
      toneStopRef.current();
      toneStopRef.current = null;
    }
  };

  const attachRemoteStream = (stream: MediaStream) => {
    const audioEl = remoteAudioRef.current;
    if (!audioEl) return;
    audioEl.srcObject = stream;
    audioEl.volume = isSpeakerOn ? 1.0 : 0.45;
    void audioEl.play().catch(() => {
      // Autoplay will resume on user gesture
    });
  };

  // Triggers direct SIM phone call fallback cleanly (only once for automatic trigger)
  const triggerDirectSimFallback = useCallback(
    (reasonText: string, viaAnchorClick = false) => {
      stopTone();
      setAutoFallbackTriggered(true);
      setStatusNote(reasonText);

      if (sessionRef.current) {
        const activeSession = sessionRef.current;
        sessionRef.current = null;
        void activeSession.endCall('ended');
      }

      if (!viaAnchorClick && simTelHref && typeof window !== 'undefined') {
        try {
          window.location.href = simTelHref;
        } catch {
          // Ignore navigation errors in restricted preview frames
        }
      }
    },
    [simTelHref]
  );

  // Sync speaker toggle to remote audio element volume
  useEffect(() => {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.volume = isSpeakerOn ? 1.0 : 0.45;
    }
  }, [isSpeakerOn]);

  // Live Call Timer (00:00) once connected
  useEffect(() => {
    if (status !== 'connected') return;
    setElapsedSeconds(0);
    const interval = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [status]);

  // Step 1 -> Step 2: 12-Second Countdown while outgoing call is connecting or ringing
  useEffect(() => {
    if (props.mode !== 'outgoing') return;
    if (status !== 'connecting' && status !== 'ringing') return;
    if (autoFallbackTriggered) return;

    const timer = window.setInterval(() => {
      setRingSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => window.clearInterval(timer);
  }, [props.mode, status, autoFallbackTriggered]);

  // Auto-trigger Direct SIM Call if offline/unanswered within 12s or WebRTC fails/declines
  useEffect(() => {
    if (props.mode !== 'outgoing') return;
    if (autoFallbackFiredRef.current) return;
    if (answerHandshakeRef.current) return;
    if (!simTelHref) return;

    const timedOut =
      (status === 'connecting' || status === 'ringing') && ringSecondsLeft <= 0;
    const failedOrDeclined = status === 'failed' || status === 'declined';

    if (timedOut || failedOrDeclined) {
      autoFallbackFiredRef.current = true;
      triggerDirectSimFallback(
        timedOut
          ? '8 सेकंड में कॉल नहीं लगी/उठी — अब सीधी SIM फोन कॉल लग रही है...'
          : 'इंटरनेट कॉल कनेक्ट नहीं हुई — अब सीधी SIM फोन कॉल लग रही है...'
      );
    }
  }, [props.mode, status, ringSecondsLeft, simTelHref, triggerDirectSimFallback]);

  // Audio playback via HTML5 <audio> WAV player:
  // - Outgoing: Play Indian telecom ringback immediately when Call is tapped (through connecting & ringing)
  // - Incoming: Play loud smartphone ringtone + vibration [800, 400, 800, 400] while ringing
  const incomingCallSessionKey =
    props.mode === 'incoming' ? props.incomingCall.callSessionId : '';
  const isIncomingAutoAnswer =
    props.mode === 'incoming' ? Boolean(props.autoAnswer) : false;
  const isOutgoingRingbackActive =
    props.mode === 'outgoing' &&
    (status === 'connecting' || status === 'ringing') &&
    !autoFallbackTriggered &&
    !answerHandshakeRef.current;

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
      if (status === 'ringing' && !isIncomingAutoAnswer && !autoFallbackTriggered) {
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
      if (vibrateTimer !== null) {
        window.clearInterval(vibrateTimer);
      }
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
    isOutgoingRingbackActive,
    status,
    props.mode,
    autoFallbackTriggered,
    incomingCallSessionKey,
    isIncomingAutoAnswer,
  ]);

  // Auto-start outgoing WebRTC call on mount
  useEffect(() => {
    if (props.mode !== 'outgoing') return;
    if (startedOutgoingRef.current) return;
    startedOutgoingRef.current = true;

    let cancelled = false;
    const resolvedTargetRole =
      props.targetRole || (props.callerRole === 'customer' ? 'delivery' : 'customer');
    const resolvedTargetRiderId =
      props.targetRiderId ||
      (props.callerRole === 'customer' ? props.order.assignedRiderId : undefined);

    void startOutgoingVoiceCall({
      orderId: props.order.orderId,
      callerRole: props.callerRole,
      targetRole: resolvedTargetRole,
      targetRiderId: resolvedTargetRiderId,
      targetSellerId: props.targetSellerId,
      callerShopName: props.callerShopName,
      customerMobile: props.order.customerMobile,
      brandName,
      handlers: {
        onStatusChange: (nextStatus, msg) => {
          if (cancelled) return;
          if (nextStatus === 'connecting' && msg === 'कॉल जुड़ रही है...') {
            answerHandshakeRef.current = true;
          } else if (nextStatus === 'connected') {
            answerHandshakeRef.current = true;
          }
          setStatus(nextStatus);
          if (msg) setStatusNote(msg);
          if (nextStatus === 'ended' && !autoFallbackFiredRef.current) {
            autoCloseTimerRef.current = window.setTimeout(() => {
              onClose();
            }, 1400);
          }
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

  const autoAnsweredRef = useRef(false);

  // Cleanup for incoming call unmount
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

  const handleToggleMute = () => {
    setIsMuted((prev) => {
      const next = !prev;
      sessionRef.current?.setMuted(next);
      return next;
    });
  };

  const handleAnswerIncoming = useCallback(async () => {
    if (props.mode !== 'incoming') return;
    props.onAnswered?.();
    stopTone();
    setStatus('connecting');
    setStatusNote('कॉल जुड़ रही है...');
    const session = await answerIncomingVoiceCall({
      callDoc: props.incomingCall,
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
        onRemoteStream: (stream) => attachRemoteStream(stream),
      },
    });
    sessionRef.current = session;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.mode]);

  // Immediately connect incoming WebRTC call if user already tapped Answer on the Heads-Up Banner or System Notification
  useEffect(() => {
    if (props.mode !== 'incoming' || !props.autoAnswer) return;
    if (autoAnsweredRef.current) return;
    autoAnsweredRef.current = true;
    void handleAnswerIncoming();
  }, [props.mode, props.mode === 'incoming' ? props.autoAnswer : false, handleAnswerIncoming]);

  const handleDeclineIncoming = async () => {
    if (props.mode !== 'incoming') return;
    stopTone();
    await declineIncomingVoiceCall(props.incomingCall);
    onClose();
  };

  const handleEndCall = async () => {
    stopTone();
    autoFallbackFiredRef.current = true;
    if (sessionRef.current) {
      const s = sessionRef.current;
      sessionRef.current = null;
      await s.endCall('ended');
    } else if (props.mode === 'incoming') {
      await declineIncomingVoiceCall(props.incomingCall);
    }
    onClose();
  };

  const isRecipientRingingScreen =
    props.mode === 'incoming' && status === 'ringing';
  const ringProgressPercent = Math.max(
    0,
    Math.min(100, Math.round((ringSecondsLeft / ringLimit) * 100))
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${callHeaderTitle} (${orderId})`}
      className="fixed inset-0 z-[120] bg-gradient-to-b from-[#06181F] via-[#0B2D39] to-[#081A24] text-white flex flex-col items-center justify-between px-5 py-7 sm:py-10 overflow-y-auto"
    >
      {/* Hidden WebRTC Remote Audio Player */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

      {/* Top Verified Privacy Strip + Ringtone Test Button */}
      <div className="w-full max-w-md flex flex-col items-center justify-center gap-2">
        <div className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/35 text-emerald-200 text-xs font-extrabold">
          <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>🔒 सुरक्षित इन-ऐप कॉल · सभी मोबाइल नंबर गोपनीय</span>
        </div>
        {status !== 'connected' && <TestRingtoneButton tone="dark" />}
      </div>

      {/* Center Branded Identity (ONLY Dynamic Store/App Name + Order ID in Large Bold Text) */}
      <div className="flex flex-col items-center text-center space-y-4 my-auto py-5 w-full max-w-sm">
        {/* Pulsing Ringing Emblem */}
        <div className="relative flex items-center justify-center">
          {(status === 'ringing' || status === 'connected') && (
            <>
              <span
                className={`absolute w-36 h-36 rounded-full ${
                  status === 'connected'
                    ? 'bg-emerald-500/20 animate-pulse'
                    : 'bg-emerald-400/25 animate-ping'
                }`}
              />
              <span className="absolute w-28 h-28 rounded-full bg-emerald-400/20 animate-pulse" />
            </>
          )}
          <div className="relative w-24 h-24 rounded-full bg-gradient-to-br from-[#F43397] via-[#BE185D] to-[#FB641B] p-1 shadow-2xl">
            <div className="w-full h-full rounded-full bg-[#0F172A] flex items-center justify-center overflow-hidden">
              {storeSettings.shopLogoUrl ? (
                <img
                  src={storeSettings.shopLogoUrl}
                  alt={brandName}
                  className="w-full h-full object-cover"
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <Store className="w-11 h-11 text-[#FFE500]" />
              )}
            </div>
            <span
              title="Verified Store"
              className="absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-emerald-500 text-white border-2 border-[#081A24] flex items-center justify-center shadow-lg"
            >
              <BadgeCheck className="w-5 h-5" />
            </span>
          </div>
        </div>

        {/* ONLY Dynamic Store/App Name + Order ID in Large Bold Text */}
        <div className="space-y-2.5 w-full">
          <div className="flex items-center justify-center gap-1.5 flex-wrap">
            <h2 className="font-display font-black text-2xl sm:text-3xl tracking-tight text-white leading-tight">
              {callHeaderTitle}
            </h2>
            <BadgeCheck className="w-6 h-6 text-emerald-400 shrink-0" />
          </div>

          <div className="inline-flex items-center justify-center px-4 py-2 rounded-2xl bg-white/10 border border-white/20 shadow-inner">
            <span className="font-mono font-black text-xl sm:text-2xl tracking-wider text-[#FFE500] tabular-nums">
              {orderId}
            </span>
          </div>
        </div>

        {/* Live Status: Connecting -> Ringing -> Connected + 12s Smart Countdown & Timer */}
        <div className="pt-1 space-y-2.5 w-full">
          {status === 'connected' ? (
            <>
              <p className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-extrabold">
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                <span>✅ कॉल चालू है (Connected) · HD Voice</span>
              </p>
              <p className="font-mono font-extrabold text-3xl text-white tracking-widest tabular-nums pt-1">
                {formatTimer(elapsedSeconds)}
              </p>
            </>
          ) : (
            <>
              {/* Live 12-Second Connecting / Ringing Countdown Card */}
              {props.mode === 'outgoing' &&
                (status === 'connecting' || status === 'ringing') &&
                !autoFallbackTriggered && (
                  <div
                    className={`p-3 rounded-2xl border space-y-2 text-left transition-colors ${
                      status === 'ringing'
                        ? 'bg-emerald-500/15 border-emerald-400/45'
                        : 'bg-sky-500/15 border-sky-400/40'
                    }`}
                  >
                    <div
                      className={`flex items-center justify-between gap-2 text-xs sm:text-sm font-extrabold ${
                        status === 'ringing' ? 'text-emerald-200' : 'text-sky-200'
                      }`}
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Radio
                          className={`w-4 h-4 animate-pulse shrink-0 ${
                            status === 'ringing' ? 'text-emerald-300' : 'text-sky-300'
                          }`}
                        />
                        <span>
                          {status === 'ringing'
                            ? '🔔 घंटी बज रही है (Ringing...)'
                            : '📡 कॉल जुड़ रही है (Connecting...)'}
                        </span>
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-slate-950 font-mono font-black text-xs tabular-nums ${
                          status === 'ringing' ? 'bg-emerald-400' : 'bg-sky-300'
                        }`}
                      >
                        {ringSecondsLeft}s
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                      <div
                        className={`h-full transition-all duration-1000 ease-linear ${
                          status === 'ringing' ? 'bg-emerald-400' : 'bg-sky-400'
                        }`}
                        style={{ width: `${ringProgressPercent}%` }}
                      />
                    </div>
                    <p
                      className={`text-[11px] font-semibold leading-snug ${
                        status === 'ringing'
                          ? 'text-emerald-100/90'
                          : 'text-sky-100/90'
                      }`}
                    >
                      {status === 'ringing'
                        ? `सामने वाले का फ़ोन बज रहा है। ${ringSecondsLeft}s में न उठने पर अपने-आप सीधी SIM कॉल लग जाएगी।`
                        : `सामने वाले के ऐप से सिग्नल जुड़ते ही घंटी बजेगी। ऑफ़लाइन होने पर ${ringSecondsLeft}s में सीधी SIM कॉल लग जाएगी।`}
                    </p>
                  </div>
                )}

              <p
                className={`text-xs sm:text-sm font-bold px-4 py-2.5 rounded-2xl border ${
                  autoFallbackTriggered || status === 'failed' || status === 'declined'
                    ? 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                    : status === 'ringing'
                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-100'
                      : 'bg-white/10 border-white/15 text-sky-100'
                }`}
              >
                {status === 'ringing' && props.mode === 'incoming'
                  ? `🔔 ${callHeaderTitle} आ रही है...`
                  : props.mode === 'outgoing' && status === 'ringing'
                    ? '🔔 घंटी बज रही है (Ringing...)'
                    : props.mode === 'outgoing' && status === 'connecting'
                      ? '📡 कॉल जुड़ रही है (Connecting...)'
                      : statusNote}
              </p>
            </>
          )}
        </div>
      </div>

      {/* Bottom Call Controls */}
      <div className="w-full max-w-sm space-y-3.5">
        {isRecipientRingingScreen ? (
          /* Incoming Call Answer / Decline Controls */
          <div className="grid grid-cols-2 gap-3.5">
            <button
              type="button"
              onClick={() => void handleDeclineIncoming()}
              className="min-h-[60px] px-4 rounded-2xl bg-red-600 hover:bg-red-700 active:scale-95 text-white font-display font-extrabold text-sm sm:text-base flex flex-col items-center justify-center gap-1 shadow-xl cursor-pointer touch-manipulation"
            >
              <X className="w-6 h-6" />
              <span>❌ काटें (Decline)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleAnswerIncoming()}
              className="min-h-[60px] px-4 rounded-2xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white font-display font-extrabold text-sm sm:text-base flex flex-col items-center justify-center gap-1 shadow-xl ring-4 ring-emerald-400/30 cursor-pointer touch-manipulation"
            >
              <Phone className="w-6 h-6 animate-bounce" />
              <span>📞 कॉल उठाएँ (Answer)</span>
            </button>
          </div>
        ) : (
          /* Active / Outgoing Call Controls: Mute, Speaker, Red End Call + Instant Direct SIM Call */
          <div className="space-y-3.5">
            {/* Step 2 Prominent 1-Tap Direct SIM Call Fallback Button (Always accessible without waiting 15s) */}
            {props.mode === 'outgoing' && simTelHref && status !== 'connected' && (
              <a
                href={simTelHref}
                onClick={() => {
                  autoFallbackFiredRef.current = true;
                  triggerDirectSimFallback(
                    'सीधी SIM फोन कॉल शुरू की जा रही है...',
                    true
                  );
                }}
                className="w-full min-h-[52px] px-4 py-2.5 rounded-2xl bg-gradient-to-r from-[#F59E0B] to-[#FB641B] hover:opacity-95 active:scale-[0.99] text-slate-950 font-display font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg ring-2 ring-amber-300/60 cursor-pointer touch-manipulation"
              >
                <PhoneCall className="w-4 h-4 shrink-0" />
                <span>📲 कॉल नहीं लग रही? सीधी फोन कॉल करें (Direct Call)</span>
              </a>
            )}

            <div className="grid grid-cols-3 gap-3 items-center">
              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
                className={`min-h-[64px] rounded-2xl border flex flex-col items-center justify-center gap-1.5 text-xs font-extrabold transition cursor-pointer touch-manipulation ${
                  isMuted
                    ? 'bg-amber-400 text-slate-950 border-amber-300'
                    : 'bg-white/12 hover:bg-white/20 text-white border-white/15'
                }`}
              >
                {isMuted ? (
                  <MicOff className="w-5 h-5" />
                ) : (
                  <Mic className="w-5 h-5" />
                )}
                <span>{isMuted ? 'Muted' : 'Mute'}</span>
              </button>

              <button
                type="button"
                onClick={() => void handleEndCall()}
                aria-label="End Call"
                className="min-h-[64px] rounded-2xl bg-red-600 hover:bg-red-700 active:scale-95 text-white flex flex-col items-center justify-center gap-1.5 text-xs font-extrabold shadow-xl ring-4 ring-red-500/30 cursor-pointer touch-manipulation"
              >
                <PhoneOff className="w-6 h-6" />
                <span>End Call</span>
              </button>

              <button
                type="button"
                onClick={() => setIsSpeakerOn((prev) => !prev)}
                aria-label={isSpeakerOn ? 'Turn speaker off' : 'Turn speaker on'}
                className={`min-h-[64px] rounded-2xl border flex flex-col items-center justify-center gap-1.5 text-xs font-extrabold transition cursor-pointer touch-manipulation ${
                  isSpeakerOn
                    ? 'bg-emerald-500/25 text-emerald-200 border-emerald-400/50'
                    : 'bg-white/12 hover:bg-white/20 text-white border-white/15'
                }`}
              >
                {isSpeakerOn ? (
                  <Volume2 className="w-5 h-5" />
                ) : (
                  <Volume1 className="w-5 h-5" />
                )}
                <span>{isSpeakerOn ? 'Speaker On' : 'Speaker'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

