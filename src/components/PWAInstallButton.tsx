import React, { useEffect, useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { TripSplitLogo } from './uiPrimitives';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!showIOSGuide) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [showIOSGuide]);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Install TripSplit app"
        title="Install app"
        className="h-10 px-3 sm:px-3.5 rounded-full bg-surface-container-lowest ts-card text-on-surface flex items-center gap-1.5 text-[12px] font-label font-semibold hover:bg-surface-container-low ts-btn cursor-pointer shrink-0"
      >
        <Download className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">Install</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="Install TripSplit on iPhone or iPad"
          title="Install app"
          className="h-10 px-3 sm:px-3.5 rounded-full bg-surface-container-lowest ts-card text-on-surface flex items-center gap-1.5 text-[12px] font-label font-semibold hover:bg-surface-container-low ts-btn cursor-pointer shrink-0"
        >
          <Download className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Install</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 ts-backdrop-in"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="ios-install-title"
              className="w-full max-w-sm rounded-3xl bg-surface-container-lowest ts-card p-6 ts-modal-in flex flex-col gap-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <TripSplitLogo size="md" />
                  <div>
                    <h3
                      id="ios-install-title"
                      className="font-title text-[17px] font-bold text-on-surface"
                    >
                      Install TripSplit
                    </h3>
                    <p className="text-[12px] text-on-surface-variant">
                      Add to your home screen
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-surface-container-low text-on-surface-variant flex items-center justify-center hover:bg-surface-container cursor-pointer ts-btn"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <ol className="flex flex-col gap-2.5 text-[13px] text-on-surface leading-relaxed">
                <li className="flex items-center gap-2.5 rounded-2xl bg-surface-container-low px-3.5 py-2.5">
                  <span className="w-6 h-6 rounded-full bg-primary text-on-primary text-[11px] font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span className="flex items-center gap-1 flex-wrap">
                    Tap <Share className="w-3.5 h-3.5 inline text-secondary" aria-hidden="true" />{' '}
                    <strong>Share</strong> in Safari.
                  </span>
                </li>
                <li className="flex items-center gap-2.5 rounded-2xl bg-surface-container-low px-3.5 py-2.5">
                  <span className="w-6 h-6 rounded-full bg-primary text-on-primary text-[11px] font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    Tap <strong>Add to Home Screen</strong>.
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full h-11 rounded-2xl bg-primary text-on-primary text-[14px] font-label font-semibold hover:opacity-90 cursor-pointer ts-btn"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
