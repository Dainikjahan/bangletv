import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import Hls from 'hls.js';
import { Maximize2, Volume2, VolumeX, X, GripHorizontal } from 'lucide-react';
import type { BroadcastItem } from '../types/broadcast';
import ChannelLogoAvatar from './ChannelLogoAvatar';

interface MiniFloatingPlayerProps {
  channel: BroadcastItem;
  onExpand: () => void;
  onClose: () => void;
}

function getYouTubeId(channel: BroadcastItem): string | null {
  if (channel.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(channel.youtubeId)) {
    return channel.youtubeId;
  }
  const match = channel.videoUrl?.match(
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/
  );
  return match ? match[1] : null;
}

export default function MiniFloatingPlayer({
  channel,
  onExpand,
  onClose,
}: MiniFloatingPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );

  const hlsUrl = channel.hlsUrl || (channel.videoUrl?.includes('.m3u8') ? channel.videoUrl : '');
  const ytId = getYouTubeId(channel);
  const ytChannel =
    channel.streamType === 'youtube' && channel.youtubeChannelId?.startsWith('UC')
      ? channel.youtubeChannelId
      : null;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || channel.streamType === 'youtube') return;

    let hls: Hls | null = null;
    let triedProxyFallback = false;

    const attachHls = (sourceUrl: string) => {
      if (hls) hls.destroy();
      hls = new Hls({ enableWorker: true, lowLatencyMode: true, maxBufferLength: 15 });
      hls.loadSource(sourceUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_evt, data) => {
        if (
          data.fatal &&
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          !triedProxyFallback &&
          sourceUrl.startsWith('https://')
        ) {
          triedProxyFallback = true;
          attachHls(`/api/hls-proxy?url=${encodeURIComponent(sourceUrl)}`);
        }
      });
    };

    if (hlsUrl && Hls.isSupported()) {
      attachHls(hlsUrl);
    } else if (channel.videoUrl) {
      video.src = channel.videoUrl;
      video.play().catch(() => {});
    }

    return () => {
      if (hls) hls.destroy();
    };
  }, [hlsUrl, channel.videoUrl, channel.streamType]);

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: offset.x,
      origY: offset.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    setOffset({
      x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
      y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
    });
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const origin = typeof window !== 'undefined' ? encodeURIComponent(window.location.origin) : '';

  return (
    <div
      style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      className="fixed bottom-20 lg:bottom-5 right-4 z-40 w-72 sm:w-80 rounded-2xl overflow-hidden bg-[#101015] border border-white/15 shadow-[0_18px_50px_rgba(0,0,0,0.75)] text-white"
    >
      {/* Draggable Header */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        className="px-3 py-2 bg-[#16161D] border-b border-white/10 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing touch-none"
      >
        <div className="flex items-center gap-2 min-w-0">
          <GripHorizontal size={13} className="text-[#6E6E73] shrink-0" />
          <ChannelLogoAvatar channel={channel} size="sm" />
          <span className="text-xs font-bold truncate">{channel.title}</span>
        </div>

        <div className="flex items-center gap-1 shrink-0" onPointerDown={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => setIsMuted((prev) => !prev)}
            className="p-1.5 rounded-full hover:bg-white/10 text-white cursor-pointer"
            title={isMuted ? 'Unmute Mini Player' : 'Mute Mini Player'}
          >
            {isMuted ? (
              <VolumeX size={13} className="text-[#FF453A]" />
            ) : (
              <Volume2 size={13} className="text-[#30D158]" />
            )}
          </button>

          <button
            type="button"
            onClick={onExpand}
            className="p-1.5 rounded-full hover:bg-white/10 text-[#3898FF] cursor-pointer"
            title="Return to Full Live TV"
          >
            <Maximize2 size={13} />
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-white/10 text-[#8E8E93] hover:text-white cursor-pointer"
            title="Close Mini Player"
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* Video Body */}
      <div className="relative aspect-video bg-black">
        {channel.streamType === 'youtube' && (ytChannel || ytId) ? (
          <iframe
            key={`mini-${channel.id}-${ytChannel || ytId}`}
            src={
              ytChannel
                ? `https://www.youtube.com/embed/live_stream?channel=${ytChannel}&autoplay=1&mute=${isMuted ? 1 : 0}&playsinline=1&rel=0&modestbranding=1${origin ? `&origin=${origin}` : ''}`
                : `https://www.youtube.com/embed/${ytId}?autoplay=1&mute=${isMuted ? 1 : 0}&playsinline=1&rel=0&loop=1&playlist=${ytId}&modestbranding=1${origin ? `&origin=${origin}` : ''}`
            }
            title={channel.title}
            className="w-full h-full border-0"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
            allowFullScreen
          />
        ) : (
          <video
            ref={videoRef}
            playsInline
            autoPlay
            muted={isMuted}
            loop
            className="w-full h-full object-contain"
          />
        )}
      </div>
    </div>
  );
}
