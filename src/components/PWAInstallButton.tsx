import { useState } from 'react';
import { Download, Share, X, WifiOff } from 'lucide-react';
import { usePWAInstall, useOnlineStatus } from '../hooks/usePWAInstall';

export function PWAInstallButton({ isDark = true }: { isDark?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`px-3 py-1.5 border font-semibold rounded-full text-xs flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-2xs ${
          isDark
            ? 'bg-[#18181E] hover:bg-[#222228] border-[#2A2A32] text-[#30D158]'
            : 'bg-[#F5F5F7] hover:bg-[#E5E5EA] border-[#E5E5EA] text-[#15803D]'
        }`}
        title="Install Bengal TV App"
      >
        <Download size={13} />
        <span className="hidden sm:inline">Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`px-3 py-1.5 border font-semibold rounded-full text-xs flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-2xs ${
            isDark
              ? 'bg-[#18181E] hover:bg-[#222228] border-[#2A2A32] text-white'
              : 'bg-[#F5F5F7] hover:bg-[#E5E5EA] border-[#E5E5EA] text-[#1D1D1F]'
          }`}
          title="Install on iPhone or iPad"
        >
          <Download size={13} className="text-[#3390EC]" />
          <span className="hidden sm:inline">App</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4">
            <div className="w-full max-w-sm rounded-3xl bg-[#141418] border border-white/15 p-6 shadow-2xl text-white">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold">Install Bengal TV</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1.5 rounded-full hover:bg-white/10 text-[#8E8E93] hover:text-white cursor-pointer"
                  aria-label="Close install instructions"
                >
                  <X size={16} />
                </button>
              </div>
              <p className="text-xs text-[#AEAEB2] leading-relaxed space-y-2">
                <span className="flex items-center gap-2">
                  <Share size={14} className="text-[#3390EC] shrink-0" />
                  <span>
                    1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.
                  </span>
                </span>
                <span className="block pl-6">
                  2. Scroll down and tap <strong>Add to Home Screen</strong>.
                </span>
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-full bg-[#0066CC] hover:bg-[#0A84FF] py-2 text-xs font-semibold text-white transition-colors cursor-pointer"
              >
                Got It
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-16 lg:bottom-4 left-4 z-50 flex items-center gap-2 rounded-full bg-[#B45309] border border-amber-300/30 px-4 py-2 text-xs font-semibold text-white shadow-xl">
      <WifiOff size={14} className="shrink-0" />
      <span>Offline Mode — Live streams will resume when reconnected.</span>
    </div>
  );
}
