import React, { useRef, useState } from 'react';
import { Mic, MicOff, Volume2, VolumeX } from 'lucide-react';
import { speakHindiText, useHindiVoiceGuide } from '../utils/hindiVoiceGuide';
import {
  isSpeechRecognitionSupported,
  SpeechRecognitionInstance,
  startVoiceRecognition,
} from '../utils/voiceSupport';

interface HindiVoiceToggleButtonProps {
  tone?: 'dark' | 'light' | 'amber';
  compact?: boolean;
  className?: string;
}

export const HindiVoiceToggleButton: React.FC<HindiVoiceToggleButtonProps> = ({
  tone = 'dark',
  compact = false,
  className = '',
}) => {
  const { voiceEnabled, toggleVoice } = useHindiVoiceGuide();

  const styleByTone =
    tone === 'light'
      ? voiceEnabled
        ? 'bg-teal-50 hover:bg-teal-100 border-teal-300 text-teal-900'
        : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-600'
      : tone === 'amber'
        ? voiceEnabled
          ? 'bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-950'
          : 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-600'
        : voiceEnabled
          ? 'bg-white/20 hover:bg-white/30 border-white/30 text-white'
          : 'bg-black/25 hover:bg-black/35 border-white/20 text-white/75';

  return (
    <button
      type="button"
      onClick={toggleVoice}
      aria-pressed={voiceEnabled}
      title={
        voiceEnabled
          ? 'हिंदी वॉइस गाइड बंद करें (Mute Hindi Guide)'
          : 'हिंदी वॉइस गाइड चालू करें (Enable Hindi Guide)'
      }
      className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation transition-colors ${styleByTone} ${className}`}
    >
      {voiceEnabled ? (
        <Volume2
          className={`w-4 h-4 shrink-0 ${
            tone === 'dark' ? 'text-[#FFE500]' : 'text-teal-700'
          }`}
        />
      ) : (
        <VolumeX className="w-4 h-4 shrink-0 opacity-75" />
      )}
      <span>
        {compact
          ? voiceEnabled
            ? 'हिंदी गाइड ON'
            : 'गाइड OFF'
          : voiceEnabled
            ? 'हिंदी गाइड: चालू'
            : 'हिंदी गाइड: बंद'}
      </span>
    </button>
  );
};

interface FieldVoiceButtonProps {
  text: string;
  fieldKey?: string;
  label?: string;
  tone?: 'teal' | 'blue' | 'pink' | 'dark';
  className?: string;
}

export const FieldVoiceButton: React.FC<FieldVoiceButtonProps> = ({
  text,
  fieldKey,
  label = 'सुनें',
  tone = 'teal',
  className = '',
}) => {
  const toneClass =
    tone === 'dark'
      ? 'bg-white/15 hover:bg-white/25 text-[#FFE500] border-white/25'
      : tone === 'blue'
        ? 'bg-blue-50 hover:bg-blue-100 text-blue-800 border-blue-200'
        : tone === 'pink'
          ? 'bg-rose-50 hover:bg-rose-100 text-rose-800 border-rose-200'
          : 'bg-teal-50 hover:bg-teal-100 text-teal-800 border-teal-200';

  return (
    <button
      type="button"
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        speakHindiText(text, { key: fieldKey || text, force: true });
      }}
      title="इस बॉक्स का निर्देश हिंदी में सुनें"
      aria-label={`हिंदी में निर्देश सुनें: ${label}`}
      className={`min-h-[26px] px-2 py-0.5 rounded-lg border text-[10px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation transition-colors ${toneClass} ${className}`}
    >
      <Volume2 className="w-3 h-3 shrink-0" />
      <span>{label}</span>
    </button>
  );
};

interface HindiVoiceMicButtonProps {
  onTranscript: (text: string, isFinal: boolean) => void;
  onUnsupportedOrError?: (msg: string) => void;
  promptSpeech?: string;
  label?: string;
  compact?: boolean;
  className?: string;
}

export const HindiVoiceMicButton: React.FC<HindiVoiceMicButtonProps> = ({
  onTranscript,
  onUnsupportedOrError,
  promptSpeech,
  label = 'बोलकर भरें',
  compact = false,
  className = '',
}) => {
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const supported = isSpeechRecognitionSupported();

  const handleToggle = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();

    if (!supported) {
      const msg =
        'इस ब्राउज़र में वॉइस टाइपिंग सपोर्ट नहीं है — कृपया कीबोर्ड से भरें या Chrome खोलें।';
      speakHindiText(msg, { key: 'mic-unsupported', force: true });
      onUnsupportedOrError?.(msg);
      return;
    }

    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    if (promptSpeech) {
      speakHindiText(promptSpeech, { key: `mic-prompt-${label}`, force: true });
    }

    recognitionRef.current = startVoiceRecognition({
      lang: 'hi-IN',
      onStart: () => setListening(true),
      onResult: (transcript, isFinal) => {
        if (transcript) {
          onTranscript(transcript, isFinal);
        }
      },
      onEnd: () => setListening(false),
      onError: () => {
        setListening(false);
        const msg = 'माइक की अनुमति दें और साफ़ हिंदी में बोलें।';
        onUnsupportedOrError?.(msg);
      },
    });
  };

  return (
    <button
      type="button"
      onClick={handleToggle}
      title="माइक दबाकर हिंदी में बोलें (Zero-Typing Input)"
      aria-pressed={listening}
      className={`min-h-[28px] px-2.5 py-1 rounded-lg border text-[10px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer touch-manipulation transition-colors ${
        listening
          ? 'bg-red-600 text-white border-red-700 animate-pulse'
          : 'bg-amber-50 hover:bg-amber-100 text-amber-950 border-amber-300'
      } ${className}`}
    >
      {listening ? (
        <MicOff className="w-3 h-3 shrink-0" />
      ) : (
        <Mic className="w-3 h-3 shrink-0 text-rose-600" />
      )}
      <span>
        {listening ? 'सुन रहे हैं...' : compact ? 'बोलें' : label}
      </span>
    </button>
  );
};
