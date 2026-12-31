import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  Loader2,
  Mic,
  MicOff,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { StoreOrder, StoreSettings } from '../types';
import {
  isSpeechRecognitionSupported,
  SpeechRecognitionInstance,
  startVoiceRecognition,
} from '../utils/voiceSupport';

export type DeliveryGuardStageTone = 'info' | 'active' | 'doorstep' | 'warning';

export interface AutoDeliveryGuardAdvice {
  tone: DeliveryGuardStageTone;
  badgeText: string;
  messageHindi: string;
  voiceText: string;
}

export function getAutoDeliveryGuardAdvice(
  order: StoreOrder,
  options?: {
    otpMismatch?: boolean;
    isDoorstepOrModal?: boolean;
  }
): AutoDeliveryGuardAdvice {
  if (options?.otpMismatch) {
    const msg =
      'डिलीवरी गाइड चेतावनी: OTP मैच नहीं हुआ! बिना सही OTP के पार्सल न दें।';
    return {
      tone: 'warning',
      badgeText: 'OTP चेतावनी',
      messageHindi: msg,
      voiceText: msg,
    };
  }

  const amount = Math.round(order.grandTotal || 0);
  const isCod = order.paymentMethod === 'COD';

  if (order.reachedCustomerAt || options?.isDoorstepOrModal) {
    const payHint = isCod ? '(Cash/UPI) लें' : '(Prepaid — ₹0 लेना है)';
    const msg = `डिलीवरी गाइड सलाह: पहले ग्राहक को पार्सल दें, फिर उनसे ₹${amount} ${payHint} और उनका 4-अंकों का OTP नीचे बॉक्स में डालें।`;
    return {
      tone: 'doorstep',
      badgeText: 'डोरस्टेप जांच',
      messageHindi: msg,
      voiceText: msg,
    };
  }

  if (order.status === 'Out for Delivery') {
    const msg =
      'डिलीवरी गाइड सलाह: Google Maps से रास्ता देखें और ज़रूरत पड़े तो ग्राहक को कॉल करें।';
    return {
      tone: 'active',
      badgeText: 'रास्ते में',
      messageHindi: msg,
      voiceText: msg,
    };
  }

  const departurePayLabel = isCod ? 'COD लेना है' : 'Prepaid है';
  const msg = `डिलीवरी गाइड सलाह: पार्सल चेक करें, ₹${amount} ${departurePayLabel}, फिर 'रास्ते में है' दबाएं।`;
  return {
    tone: 'info',
    badgeText: 'निकलने से पहले',
    messageHindi: msg,
    voiceText: msg,
  };
}

interface DeliveryAiGuardBarProps {
  title?: string;
  badgeText?: string;
  messageHindi: string;
  tone?: DeliveryGuardStageTone;
  compact?: boolean;
  onSpeak?: () => void;
  onOpenAskAi?: () => void;
}

export const DeliveryAiGuardBar: React.FC<DeliveryAiGuardBarProps> = ({
  title = 'डिलीवरी गाइड',
  badgeText,
  messageHindi,
  tone = 'info',
  compact = false,
  onSpeak,
  onOpenAskAi,
}) => {
  const toneClasses: Record<DeliveryGuardStageTone, string> = {
    info: 'bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 border-cyan-400/50 text-white shadow-[0_0_20px_rgba(34,211,238,0.18)]',
    active:
      'bg-gradient-to-r from-slate-900 via-blue-950 to-teal-950 border-emerald-400/60 text-white shadow-[0_0_20px_rgba(16,185,129,0.22)]',
    doorstep:
      'bg-gradient-to-r from-emerald-950 via-teal-950 to-slate-900 border-emerald-400 text-white shadow-[0_0_22px_rgba(16,185,129,0.28)]',
    warning:
      'bg-gradient-to-r from-red-950 via-rose-950 to-amber-950 border-red-400 text-white shadow-[0_0_24px_rgba(239,68,68,0.35)]',
  };

  const iconBg: Record<DeliveryGuardStageTone, string> = {
    info: 'bg-cyan-400/20 text-cyan-300 border border-cyan-400/40',
    active: 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/40',
    doorstep: 'bg-emerald-400/25 text-emerald-200 border border-emerald-300/50',
    warning: 'bg-red-500/30 text-amber-300 border border-red-400/60',
  };

  return (
    <div
      className={`rounded-2xl border ${toneClasses[tone]} ${
        compact ? 'p-3' : 'p-3.5 sm:p-4'
      } space-y-2 transition-all`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-7 h-7 sm:w-8 sm:h-8 rounded-xl flex items-center justify-center shrink-0 ${iconBg[tone]}`}
          >
            {tone === 'warning' ? (
              <AlertTriangle className="w-4 h-4 animate-pulse" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
          </span>
          <div className="min-w-0 flex flex-wrap items-center gap-1.5">
            <span className="font-display font-extrabold text-xs sm:text-sm tracking-tight text-white">
              {title}
            </span>
            {badgeText && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                  tone === 'warning'
                    ? 'bg-red-500 text-white'
                    : 'bg-white/15 text-cyan-100 border border-white/20'
                }`}
              >
                {badgeText}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onSpeak && (
            <button
              type="button"
              onClick={onSpeak}
              title="हिंदी में सुनें"
              aria-label="हिंदी में सुनें"
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 text-cyan-200 inline-flex items-center justify-center cursor-pointer touch-manipulation"
            >
              <Volume2 className="w-4 h-4" />
            </button>
          )}
          {onOpenAskAi && (
            <button
              type="button"
              onClick={onOpenAskAi}
              className="min-h-[34px] px-3 rounded-xl bg-gradient-to-r from-[#FFE500] to-amber-300 hover:brightness-105 active:scale-95 text-slate-950 text-[11px] sm:text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer touch-manipulation"
            >
              <Mic className="w-3.5 h-3.5 shrink-0" />
              <span>डिलीवरी गाइड से पूछें</span>
            </button>
          )}
        </div>
      </div>

      <p
        className={`text-xs sm:text-[13px] font-bold leading-relaxed ${
          tone === 'warning' ? 'text-amber-100' : 'text-slate-100'
        }`}
      >
        {messageHindi}
      </p>
    </div>
  );
};

interface QuickRiderTopic {
  question: string;
  sopFallbackHindi: string;
}

const RIDER_QUICK_QUESTIONS: QuickRiderTopic[] = [
  {
    question: 'ग्राहक फोन नहीं उठा रहा',
    sopFallbackHindi:
      '1) पहले ऐप से "ग्राहक को कॉल करें" दबाएं — 15 सेकंड में अपने आप डायरेक्ट कॉल जुड़ जाएगा।\n2) दरवाज़े पर 2–3 मिनट इंतज़ार करें और आसपास पूछें।\n3) फिर भी संपर्क न हो तो "डिलीवरी नहीं हो सकी (Attempt Failed)" में "फोन बंद" या "ग्राहक उपलब्ध नहीं" चुनकर सबमिट करें।',
  },
  {
    question: 'पैसे खुले नहीं हैं',
    sopFallbackHindi:
      '1) ग्राहक को तुरंत "UPI-QR से मिला" विकल्प दिखाएं और स्टोर के UPI ID/QR पर ऑनलाइन पेमेंट करवाएं।\n2) यदि ग्राहक केवल कैश दे रहे हैं, तो पास की दुकान से छुट्टे लें या बाकी राशि के लिए ओनर सपोर्ट से बात करें।\n3) पेमेंट पूरा होने के बाद ही 4-अंकों का OTP लेकर "डिलीवरी पूरी हुई" दबाएं।',
  },
  {
    question: 'गलत पता है',
    sopFallbackHindi:
      '1) पहले ग्राहक को इन-ऐप कॉल करके नजदीकी लैंडमार्क (Landmark) या WhatsApp लोकेशन पूछें।\n2) यदि ग्राहक दूसरे क्षेत्र/दूर का पता बताएं या कॉल न लगे, तो बिना ओनर की मंज़ूरी के बाहर न जाएं।\n3) कार्ड पर "डिलीवरी नहीं हो सकी (Attempt Failed)" दबाएं और कारण में "पता गलत" चुनें।',
  },
  {
    question: 'वापसी कैसे करें',
    sopFallbackHindi:
      '1) ऊपर "🔙 वापसी पिकअप" टैब खोलें।\n2) ग्राहक के घर पहुँचकर सामान का असली टैग, पैकिंग और फोटो से कंडीशन मिलाएं।\n3) ग्राहक से 4-अंकों का वापसी Pickup OTP पूछकर डालें (बिना OTP के सामान न लें) और "Picked Up" दबाकर ओनर के पास जमा करें।',
  },
];

interface GuardChatItem {
  id: string;
  role: 'rider' | 'ai' | 'error';
  text: string;
  sopHindi?: string;
}

interface DeliveryAiGuardChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  activeOrder?: StoreOrder | null;
  storeSettings: StoreSettings;
  onSpeakHindi?: (text: string) => void;
}

export const DeliveryAiGuardChatModal: React.FC<
  DeliveryAiGuardChatModalProps
> = ({ isOpen, onClose, activeOrder, storeSettings, onSpeakHindi }) => {
  const [messages, setMessages] = useState<GuardChatItem[]>([
    {
      id: 'welcome',
      role: 'ai',
      text: 'नमस्ते राइडर साथी! मैं आपका डिलीवरी गाइड हूँ। डिलीवरी के रास्ते में कोई भी दिक्कत आए — नीचे दिए गए बटन दबाएं या माइक से अपना सवाल पूछें।',
    },
  ]);
  const [inputText, setInputText] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const voiceSupported = isSpeechRecognitionSupported();

  useEffect(() => {
    if (isOpen) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else {
      recognitionRef.current?.abort();
      setIsListening(false);
    }
  }, [isOpen, messages.length]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
    };
  }, []);

  if (!isOpen) return null;

  const shopName = storeSettings.shopName?.trim() || 'ZivkoShop';
  const supportPhone =
    storeSettings.deliverySupportNumber ||
    storeSettings.ownerCallNumber ||
    storeSettings.supportPhone ||
    storeSettings.whatsappNumber ||
    '8077113919';

  const askGuardQuestion = async (
    rawQuestion: string,
    sopFallback?: string
  ) => {
    const clean = rawQuestion.trim();
    if (!clean || isLoading) return;

    const matchedSop =
      sopFallback ||
      RIDER_QUICK_QUESTIONS.find((q) => q.question === clean)?.sopFallbackHindi;

    setMessages((prev) => [
      ...prev,
      { id: `r-${Date.now()}`, role: 'rider', text: clean },
    ]);
    setInputText('');
    setIsLoading(true);

    try {
      const response = await fetch('/api/gemini/delivery-guard-assist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: clean,
          storeName: shopName,
          supportPhone,
          upiId: storeSettings.upiId || '',
          // Strictly omit deliveryOtp so OTP is never exposed in prompts
          orderContext: activeOrder
            ? {
                orderId: activeOrder.orderId,
                status: activeOrder.status,
                paymentMethod: activeOrder.paymentMethod,
                grandTotal: activeOrder.grandTotal,
                customerCity: activeOrder.cityState,
                reachedCustomer: Boolean(activeOrder.reachedCustomerAt),
              }
            : undefined,
        }),
      });

      const payload = (await response.json()) as {
        ok?: boolean;
        error?: string;
        data?: { replyHindi?: string };
      };

      if (!response.ok || !payload.ok || !payload.data?.replyHindi) {
        const errMsg =
          payload.error ||
          'डिलीवरी गाइड अभी सर्वर से जुड़ नहीं पाया है। कृपया इंटरनेट जांचें या नीचे स्टोर नियम देखें।';
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'error',
            text: errMsg,
            sopHindi: matchedSop,
          },
        ]);
        return;
      }

      const aiText = payload.data.replyHindi.trim();
      setMessages((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'ai', text: aiText },
      ]);
      onSpeakHindi?.(aiText);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'error',
          text: 'नेटवर्क कमजोर होने से डिलीवरी गाइड से संपर्क नहीं हो पाया।',
          sopHindi:
            matchedSop ||
            `समस्या बनी रहे तो तुरंत स्टोर सपोर्ट (+91 ${String(supportPhone)
              .replace(/\D/g, '')
              .slice(-10)}) को कॉल करें।`,
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleToggleMic = () => {
    if (!voiceSupported) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'error',
          text: 'इस ब्राउज़र में वॉइस माइक उपलब्ध नहीं है। कृपया सवाल टाइप करें या ऊपर बटन दबाएं।',
        },
      ]);
      return;
    }
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    recognitionRef.current = startVoiceRecognition({
      lang: 'hi-IN',
      onStart: () => setIsListening(true),
      onResult: (transcript, isFinal) => {
        setInputText(transcript);
        if (isFinal && transcript.trim()) {
          setIsListening(false);
          void askGuardQuestion(transcript.trim());
        }
      },
      onEnd: () => setIsListening(false),
      onError: () => setIsListening(false),
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="डिलीवरी गाइड से पूछें"
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-2xl flex flex-col max-h-[90vh] border border-cyan-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-cyan-400/20 border border-cyan-400/50 text-cyan-300 flex items-center justify-center shrink-0">
              <Bot className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display font-extrabold text-sm sm:text-base flex items-center gap-1.5">
                <span>डिलीवरी गाइड से पूछें</span>
                <Sparkles className="w-3.5 h-3.5 text-[#FFE500]" />
              </h2>
              <p className="text-[11px] text-cyan-200 truncate">
                {activeOrder
                  ? `सक्रिय ऑर्डर: ${activeOrder.orderId} · ${activeOrder.paymentMethod} ₹${activeOrder.grandTotal}`
                  : 'डिलीवरी सहायता व तुरंत हिंदी निर्देश'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="बंद करें"
            className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Quick Question Chips */}
        <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 space-y-1.5">
          <p className="text-[11px] font-extrabold text-slate-600">
            तुरंत सवाल चुनें (1-Tap Hindi Guide):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {RIDER_QUICK_QUESTIONS.map((item) => (
              <button
                key={item.question}
                type="button"
                disabled={isLoading}
                onClick={() =>
                  void askGuardQuestion(item.question, item.sopFallbackHindi)
                }
                className="min-h-[34px] px-3 py-1.5 rounded-full bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-950 text-xs font-extrabold cursor-pointer touch-manipulation transition-colors disabled:opacity-50"
              >
                {item.question}
              </button>
            ))}
          </div>
        </div>

        {/* Chat History */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 bg-slate-50/40 min-h-[220px]">
          {messages.map((m) => (
            <div
              key={m.id}
              className={`flex ${
                m.role === 'rider' ? 'justify-end' : 'justify-start'
              }`}
            >
              <div
                className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed space-y-2 ${
                  m.role === 'rider'
                    ? 'bg-[#1D4ED8] text-white font-bold rounded-br-sm'
                    : m.role === 'error'
                      ? 'bg-amber-50 border border-amber-300 text-amber-950 rounded-bl-sm'
                      : 'bg-white border border-slate-200 text-slate-900 font-medium shadow-2xs rounded-bl-sm'
                }`}
              >
                <div className="whitespace-pre-line">{m.text}</div>
                {m.sopHindi && (
                  <div className="p-2.5 rounded-xl bg-white border border-amber-200 text-slate-800 text-xs whitespace-pre-line">
                    <p className="font-extrabold text-amber-900 mb-1">
                      📋 स्टोर डिलीवरी नियम (Offline SOP):
                    </p>
                    {m.sopHindi}
                  </div>
                )}
                {m.role === 'ai' && onSpeakHindi && (
                  <button
                    type="button"
                    onClick={() => onSpeakHindi(m.text)}
                    className="inline-flex items-center gap-1 text-[11px] font-extrabold text-indigo-700 hover:text-indigo-900 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>आवाज़ में सुनें</span>
                  </button>
                )}
              </div>
            </div>
          ))}
          {isLoading && (
            <div className="flex justify-start">
              <div className="px-3.5 py-2.5 rounded-2xl bg-white border border-slate-200 text-xs font-bold text-slate-600 inline-flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
                <span>डिलीवरी गाइड हिंदी में समाधान तैयार कर रहा है...</span>
              </div>
            </div>
          )}
          <div ref={scrollEndRef} />
        </div>

        {/* Input Bar + Mic */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void askGuardQuestion(inputText);
          }}
          className="p-3 bg-white border-t border-slate-200 flex items-center gap-2"
        >
          <button
            type="button"
            onClick={handleToggleMic}
            title="बोलकर पूछें (Hindi Voice)"
            aria-label="बोलकर पूछें"
            className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 cursor-pointer touch-manipulation transition-all ${
              isListening
                ? 'bg-red-600 text-white animate-pulse'
                : 'bg-indigo-100 hover:bg-indigo-200 text-indigo-800'
            }`}
          >
            {isListening ? (
              <MicOff className="w-5 h-5" />
            ) : (
              <Mic className="w-5 h-5" />
            )}
          </button>
          <input
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            placeholder={
              isListening
                ? 'बोलिए... डिलीवरी गाइड सुन रहा है'
                : 'अपनी समस्या लिखें या माइक दबाएं...'
            }
            className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-slate-100 border border-slate-200 text-xs sm:text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
          />
          <button
            type="submit"
            disabled={isLoading || !inputText.trim()}
            className="w-11 h-11 rounded-xl bg-indigo-700 hover:bg-indigo-800 disabled:opacity-50 text-white flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
