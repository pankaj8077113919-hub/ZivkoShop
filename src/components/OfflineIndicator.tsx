import React, { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const OfflineIndicator: React.FC = () => {
  const { isOnline } = usePWAInstall();
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    const id = window.setTimeout(() => setSettled(true), 2000);
    return () => window.clearTimeout(id);
  }, []);

  if (!settled || isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-amber-100 border-b border-amber-300 text-amber-950 px-4 py-1.5 text-[11px] font-medium flex items-center justify-center gap-2"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" />
      <span>
        ऑफ़लाइन मोड — ZivkoShop कैश किए गए प्रोडक्ट दिख रहे हैं।
      </span>
    </div>
  );
};
