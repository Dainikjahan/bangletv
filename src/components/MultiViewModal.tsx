import { Fragment, useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Volume2, VolumeX, Maximize2, X, LayoutGrid, Columns2 } from 'lucide-react';
import type { BroadcastItem } from '../types/broadcast';
import ChannelLogoAvatar from './ChannelLogoAvatar';

interface MultiViewModalProps {
  channels: BroadcastItem[];
  initialChannel: BroadcastItem;
  onSelectSingle: (channel: BroadcastItem) => void;
  onClose: () => void;
}

function getYouTubeEmbedId(channel: BroadcastItem): string | null {
  if (channel.youtubeId && /^[a-zA-Z0-9_-]{11}$/.test(channel.youtubeId)) {
    return channel.youtubeId;
  }
  const match = channel.videoUrl?.match(
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/
  );
  return match ? match[1] : null;
}

function MultiViewCell({
  channel,
  allChannels,
  isAudioActive,
  onFocusAudio,
  onChangeChannel,
  onExpandSingle,
}: {
  channel: BroadcastItem;
  allChannels: BroadcastItem[];
  isAudioActive: boolean;
  onFocusAudio: () => void;
  onChangeChannel: (ch: BroadcastItem) => void;
  onExpandSingle: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsUrl = channel.hlsUrl || (channel.videoUrl?.includes('.m3u8') ? channel.videoUrl : '');
  const ytId = getYouTubeEmbedId(channel);
  const ytChannel =
    channel.streamType === 'youtube' && channel.youtubeChannelId?.startsWith('UC')
      ? channel.youtubeChannelId
      : null;

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hlsUrl || channel.streamType === 'youtube') return;

    let hls: Hls | null = null;
    if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: true, maxBufferLength: 20 });
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        video.play().catch(() => {});
      });
    } else {
      video.src = hlsUrl;
      video.play().catch(() => {});
    }

    return () => {
      if (hls) hls.destroy();
    };
  }, [hlsUrl, channel.streamType]);

  const origin = typeof window !== 'undefined' ? encodeURIComponent(window.location.origin) : '';

  return (
    <div
      onClick={onFocusAudio}
      className={`relative rounded-2xl overflow-hidden bg-[#0A0A0C] border transition-all flex flex-col cursor-pointer ${
        isAudioActive
          ? 'border-[#3390EC] ring-2 ring-[#3390EC]/40 shadow-[0_0_24px_rgba(0,102,204,0.3)]'
          : 'border-white/10 hover:border-white/25'
      }`}
    >
      {/* Top Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex items-center justify-between gap-2 px-3 py-2 bg-[#121217] border-b border-white/10 shrink-0"
      >
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <ChannelLogoAvatar channel={channel} size="sm" />
          <select
            value={channel.id}
            onChange={(e) => {
              const next = allChannels.find((c) => c.id === e.target.value);
              if (next) onChangeChannel(next);
            }}
            className="bg-[#1C1C23] border border-white/10 rounded-full px-3 py-1 text-xs font-semibold text-white truncate max-w-[200px] focus:outline-none focus:border-[#3390EC] cursor-pointer"
            aria-label="Choose channel for multi-view slot"
          >
            {allChannels.map((c) => (
              <option key={c.id} value={c.id}>
                CH {c.channelNumber || '100'} · {c.title}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={onFocusAudio}
            className={`p-1.5 rounded-full text-xs flex items-center gap-1 cursor-pointer transition-colors ${
              isAudioActive
                ? 'bg-[#30D158]/20 text-[#30D158]'
                : 'bg-white/5 text-[#8E8E93] hover:text-white'
            }`}
            title={isAudioActive ? 'Audio Focused' : 'Switch Audio to This Screen'}
          >
            {isAudioActive ? <Volume2 size={13} /> : <VolumeX size={13} />}
          </button>

          <button
            type="button"
            onClick={onExpandSingle}
            className="p-1.5 rounded-full bg-white/5 hover:bg-white/15 text-[#AEAEB2] hover:text-white cursor-pointer transition-colors"
            title="Watch Full Screen"
          >
            <Maximize2 size={13} />
          </button>
        </div>
      </div>

      {/* Video Surface */}
      <div className="relative flex-1 bg-black min-h-[180px]">
        {channel.streamType === 'youtube' && (ytChannel || ytId) ? (
          <iframe
            key={`mv-${channel.id}-${ytChannel || ytId}`}
            src={
              ytChannel
                ? `https://www.youtube.com/embed/live_stream?channel=${ytChannel}&autoplay=1&mute=${isAudioActive ? 0 : 1}&playsinline=1&rel=0&modestbranding=1${origin ? `&origin=${origin}` : ''}`
                : `https://www.youtube.com/embed/${ytId}?autoplay=1&mute=${isAudioActive ? 0 : 1}&playsinline=1&rel=0&loop=1&playlist=${ytId}&modestbranding=1${origin ? `&origin=${origin}` : ''}`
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
            muted={!isAudioActive}
            loop
            className="w-full h-full object-contain"
          />
        )}
      </div>
    </div>
  );
}

export default function MultiViewModal({
  channels,
  initialChannel,
  onSelectSingle,
  onClose,
}: MultiViewModalProps) {
  const [layout, setLayout] = useState<'2' | '4'>('4');
  const [focusedSlot, setFocusedSlot] = useState<number>(0);
  const [slots, setSlots] = useState<BroadcastItem[]>(() => {
    const others = channels.filter((c) => c.id !== initialChannel.id);
    const chosen: BroadcastItem[] = [initialChannel];
    for (let i = 0; i < 3; i++) {
      if (others[i]) chosen.push(others[i]);
      else chosen.push(initialChannel);
    }
    return chosen;
  });

  const visibleCount = layout === '2' ? 2 : 4;

  return (
    <div className="fixed inset-0 z-50 bg-black/95 backdrop-blur-xl flex flex-col p-3 sm:p-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 pb-3 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-full bg-[#0066CC]/20 text-[#3898FF]">
            <LayoutGrid size={18} />
          </div>
          <div>
            <h2 className="text-sm sm:text-base font-bold text-white">
              Multi-View Newsroom Grid
            </h2>
            <p className="text-[11px] text-[#8E8E93]">
              Click any screen to switch live audio focus
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center bg-[#141419] border border-white/10 rounded-full p-1">
            <button
              type="button"
              onClick={() => setLayout('2')}
              className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                layout === '2' ? 'bg-[#0066CC] text-white' : 'text-[#8E8E93] hover:text-white'
              }`}
            >
              <Columns2 size={13} />
              <span>2-Split</span>
            </button>
            <button
              type="button"
              onClick={() => setLayout('4')}
              className={`px-3 py-1 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                layout === '4' ? 'bg-[#0066CC] text-white' : 'text-[#8E8E93] hover:text-white'
              }`}
            >
              <LayoutGrid size={13} />
              <span>4-Quad</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full bg-[#1C1C22] hover:bg-[#282830] border border-white/10 text-white cursor-pointer transition-colors"
            aria-label="Close Multi-View"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Grid */}
      <div
        className={`flex-1 pt-3 grid gap-3 overflow-hidden ${
          layout === '2'
            ? 'grid-cols-1 md:grid-cols-2'
            : 'grid-cols-1 sm:grid-cols-2 grid-rows-2'
        }`}
      >
        {slots.slice(0, visibleCount).map((slotChannel, idx) => (
          <Fragment key={`slot-${idx}`}>
            <MultiViewCell
              channel={slotChannel}
              allChannels={channels}
              isAudioActive={focusedSlot === idx}
              onFocusAudio={() => setFocusedSlot(idx)}
              onChangeChannel={(ch) => {
                setSlots((prev) => prev.map((item, i) => (i === idx ? ch : item)));
              }}
              onExpandSingle={() => {
                onSelectSingle(slotChannel);
                onClose();
              }}
            />
          </Fragment>
        ))}
      </div>
    </div>
  );
}
