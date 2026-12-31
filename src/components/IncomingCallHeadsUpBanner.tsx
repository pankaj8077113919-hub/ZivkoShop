import React, { useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  Phone,
  PhoneIncoming,
  ShieldCheck,
  Store,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import { StoreSettings } from '../types';
import {
  acknowledgeIncomingCallRinging,
  ActiveCallDoc,
  isCallAudioUnlocked,
  startCallToneLoop,
  unlockCallAudio,
} from '../utils/webrtcCallService';
import {
  formatCleanOrderTag,
  getBrandedIncomingNotificationTitle,
  showIncomingCallSystemNotification,
} from '../utils/callNotificationService';

interface IncomingCallHeadsUpBannerProps {
  incomingCall: ActiveCallDoc;
  storeSettings: StoreSettings;
  onAnswer: () => void;
  onDecline: () => void;
}

export const IncomingCallHeadsUpBanner: React.FC<
  IncomingCallHeadsUpBannerProps
> = ({ incomingCall, storeSettings, onAnswer, onDecline }) => {
  const onAnswerRef = useRef(onAnswer);
  onAnswerRef.current = onAnswer;
  const [audioUnlocked, setAudioUnlocked] = useState<boolean>(() =>
    isCallAudioUnlocked()
  );

  const brandTitle = getBrandedIncomingNotificationTitle(
    storeSettings,
    incomingCall
  );
  const isVideoCall = incomingCall.callMediaType === 'video';
  const cleanOrderTag = formatCleanOrderTag(incomingCall.orderId);

  const handleForceSoundUnlock = () => {
    void unlockCallAudio().then((ok) => {
      if (ok) setAudioUnlocked(true);
    });
    try {
      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        navigator.vibrate([800, 400, 800, 400]);
      }
    } catch {
      // Ignore
    }
  };

  // Full-volume (volume = 1.0) HTML5 <audio> incoming ringtone loop + continuous vibration [800, 400, 800, 400] + System Push Notification + Caller Ringing Ack
  useEffect(() => {
    void acknowledgeIncomingCallRinging(incomingCall);
    const stopTone = startCallToneLoop('incoming');
    if (isCallAudioUnlocked()) {
      setAudioUnlocked(true);
    }

    const closeSystemNotification = showIncomingCallSystemNotification({
      callDoc: incomingCall,
      storeSettings,
      onNotificationClick: () => {
        onAnswerRef.current();
      },
    });

    const triggerVibration = () => {
      try {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          navigator.vibrate([800, 400, 800, 400]);
        }
      } catch {
        // Ignore
      }
    };

    triggerVibration();
    const vibrateTimer = window.setInterval(triggerVibration, 2500);

    const handleResumeOnTouch = () => {
      void unlockCallAudio().then((ok) => {
        if (ok) setAudioUnlocked(true);
      });
    };
    window.addEventListener('touchstart', handleResumeOnTouch, {
      capture: true,
      passive: true,
    });
    window.addEventListener('pointerdown', handleResumeOnTouch, {
      capture: true,
      passive: true,
    });

    return () => {
      stopTone();
      closeSystemNotification();
      window.clearInterval(vibrateTimer);
      window.removeEventListener('touchstart', handleResumeOnTouch, {
        capture: true,
      });
      window.removeEventListener('pointerdown', handleResumeOnTouch, {
        capture: true,
      });
      try {
        if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
          navigator.vibrate(0);
        }
      } catch {
        // Ignore
      }
    };
  }, [incomingCall, storeSettings]);

  return (
    <div
      role="alertdialog"
      aria-modal="false"
      aria-live="assertive"
      aria-label={`${brandTitle} ${cleanOrderTag}`}
      className="fixed top-2 inset-x-2 z-[130] flex flex-col items-center pointer-events-none"
    >
      {/* Compact Non-Overlapping Floating Heads-Up Call Bar */}
      <div
        onClick={(e) => {
          e.stopPropagation();
          handleForceSoundUnlock();
        }}
        className="pointer-events-auto w-full max-w-md animate-call-headsup-drop"
      >
        <div className="rounded-2xl bg-[#0B141A]/95 text-white border-2 border-emerald-400/80 shadow-[0_12px_32px_rgba(0,0,0,0.45)] p-2.5 sm:p-3 space-y-2 backdrop-blur-md">
          <div className="flex items-center gap-2.5">
            <div className="relative shrink-0">
              <div className="w-10 h-10 rounded-full bg-gradient-to-br from-[#F43397] via-[#BE185D] to-[#FB641B] p-0.5 shadow-sm">
                <div className="w-full h-full rounded-full bg-[#0F172A] flex items-center justify-center overflow-hidden">
                  {storeSettings.shopLogoUrl ? (
                    <img
                      src={storeSettings.shopLogoUrl}
                      alt={brandTitle}
                      className="w-full h-full object-cover"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <Store className="w-5 h-5 text-[#FFE500]" />
                  )}
                </div>
              </div>
              <span className="absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full bg-emerald-500 text-white border border-[#0B141A] flex items-center justify-center">
                <PhoneIncoming className="w-2.5 h-2.5" />
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 text-[10px] font-extrabold text-emerald-300">
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  {isVideoCall
                    ? 'इनकमिंग वीडियो कॉल • एडमिन'
                    : 'इनकमिंग कॉल • नंबर सुरक्षित'}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <p className="font-display font-black text-sm text-white truncate">
                  {brandTitle}
                </p>
                <BadgeCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="ml-auto font-mono font-extrabold text-[11px] text-[#FFE500] tabular-nums shrink-0">
                  {isVideoCall
                    ? incomingCall.targetShopName || 'स्टोर एडमिन'
                    : cleanOrderTag}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onDecline}
              className="flex-1 min-h-[38px] px-2.5 rounded-xl bg-red-600 hover:bg-red-700 active:scale-95 text-white font-display font-extrabold text-xs inline-flex items-center justify-center gap-1 cursor-pointer touch-manipulation"
            >
              <X className="w-3.5 h-3.5 shrink-0" />
              <span>काटें</span>
            </button>
            <button
              type="button"
              onClick={() => {
                handleForceSoundUnlock();
                onAnswer();
              }}
              className="flex-1 min-h-[38px] px-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 active:scale-95 text-white font-display font-extrabold text-xs inline-flex items-center justify-center gap-1 shadow-md cursor-pointer touch-manipulation"
            >
              {isVideoCall ? (
                <Video className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Phone className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isVideoCall ? 'वीडियो उठाएं' : 'उठाएं'}</span>
            </button>
            {!audioUnlocked && (
              <button
                type="button"
                onClick={handleForceSoundUnlock}
                aria-label="रिंगटोन चालू करें"
                className="min-h-[38px] px-2.5 rounded-xl bg-amber-400 text-slate-950 font-extrabold text-xs inline-flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
              >
                <Volume2 className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
