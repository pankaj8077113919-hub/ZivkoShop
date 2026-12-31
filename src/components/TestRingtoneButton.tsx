import React, { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { startIncomingRingtoneTest } from '../utils/webrtcCallService';

interface TestRingtoneButtonProps {
  compact?: boolean;
  tone?: 'dark' | 'light';
  className?: string;
}

export const TestRingtoneButton: React.FC<TestRingtoneButtonProps> = ({
  compact = false,
  tone = 'dark',
  className = '',
}) => {
  const [isTesting, setIsTesting] = useState(false);
  const stopRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      stopRef.current?.();
      stopRef.current = null;
    };
  }, []);

  const handleToggleTest = () => {
    if (isTesting) {
      stopRef.current?.();
      stopRef.current = null;
      setIsTesting(false);
      return;
    }
    setIsTesting(true);
    stopRef.current = startIncomingRingtoneTest(() => {
      stopRef.current = null;
      setIsTesting(false);
    });
  };

  const baseToneClass = isTesting
    ? 'bg-emerald-500 text-white border-emerald-300 ring-2 ring-emerald-300/60 animate-pulse'
    : tone === 'light'
      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border-emerald-300'
      : 'bg-white/15 hover:bg-white/25 text-white border-white/25';

  return (
    <button
      type="button"
      onClick={handleToggleTest}
      title="🔊 रिंगटोन टेस्ट करें (Test Ring)"
      aria-label="🔊 रिंगटोन टेस्ट करें (Test Ring)"
      className={`min-h-[38px] px-2.5 sm:px-3 rounded-xl border text-[11px] sm:text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition cursor-pointer touch-manipulation shrink-0 ${baseToneClass} ${className}`}
    >
      <Volume2
        className={`w-3.5 h-3.5 shrink-0 ${isTesting ? 'animate-bounce' : 'text-[#FFE500]'}`}
      />
      <span>
        {isTesting
          ? '🔊 बज रही है...'
          : compact
            ? 'रिंगटोन टेस्ट'
            : '🔊 रिंगटोन टेस्ट करें (Test Ring)'}
      </span>
    </button>
  );
};
