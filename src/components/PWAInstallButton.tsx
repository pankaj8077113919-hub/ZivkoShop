import React, { useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  isWhiteTheme?: boolean;
  shopName?: string;
  buttonLabel?: string;
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  isWhiteTheme = false,
  shopName = 'ZivkoShop',
  buttonLabel,
  className = '',
}) => {
  const { canInstallNatively, isIOS, isInstalled, promptInstall } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (canInstallNatively) {
      await promptInstall();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        aria-label={`Install ${shopName} App`}
        title={`Install ${shopName} App`}
        className={`min-h-[38px] px-2.5 sm:px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FACC15] ${
          isWhiteTheme
            ? 'bg-[#F3ECE4] hover:bg-[#E7DDD5] text-[#3E2723]'
            : 'bg-white/15 hover:bg-white/25 border border-white/25 text-white'
        } ${className}`}
      >
        <Download
          className={`w-4 h-4 shrink-0 ${
            isWhiteTheme ? 'text-[#3E2723]' : 'text-[#FFE500]'
          }`}
        />
        <span className={buttonLabel ? 'inline' : 'hidden xl:inline'}>
          {buttonLabel || 'Install App'}
        </span>
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Install ${shopName} App`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#231713]/70 p-3"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
        >
          <div className="bg-[#FFFDF9] text-[#231713] w-full max-w-sm rounded-2xl border border-[#E7DFD6] overflow-hidden">
            <div className="px-5 h-14 bg-[#3E2723] text-[#FFFDF9] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-[#FACC15]" />
                <h3 className="font-display font-bold text-sm">
                  Install {shopName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-lg hover:bg-white/10 active:bg-white/20 flex items-center justify-center cursor-pointer touch-manipulation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-xs sm:text-sm text-[#5D4037] leading-relaxed">
                Add <strong>{shopName}</strong> to your phone home screen for
                instant app-like shopping and offline catalog browsing.
              </p>

              {isIOS ? (
                <ol className="text-xs sm:text-sm text-[#231713] space-y-2.5 list-decimal list-inside bg-[#F7F3EE] p-3.5 rounded-xl border border-[#E7DFD6]">
                  <li>
                    Tap the{' '}
                    <Share className="inline w-3.5 h-3.5 text-[#3E2723]" />{' '}
                    <strong>Share</strong> button in Safari.
                  </li>
                  <li>
                    Scroll down and tap <strong>Add to Home Screen</strong>.
                  </li>
                  <li>
                    Tap <strong>Add</strong> in the top right corner.
                  </li>
                </ol>
              ) : (
                <ol className="text-xs sm:text-sm text-[#231713] space-y-2.5 list-decimal list-inside bg-[#F7F3EE] p-3.5 rounded-xl border border-[#E7DFD6]">
                  <li>
                    Open your browser menu (<strong>⋮</strong> in Chrome or
                    Edge).
                  </li>
                  <li>
                    Tap <strong>Install app</strong> or{' '}
                    <strong>Add to Home screen</strong>.
                  </li>
                  <li>
                    Launch <strong>{shopName}</strong> anytime from your home
                    screen.
                  </li>
                </ol>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="w-full h-10 rounded-xl bg-[#3E2723] hover:bg-[#5D4037] text-[#FFFDF9] text-sm font-bold"
              >
                Got it
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
