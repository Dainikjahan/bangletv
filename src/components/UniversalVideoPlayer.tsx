import React, { useState, useEffect, useRef, useCallback } from 'react';
import Hls from 'hls.js';
import {
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  RotateCcw,
  RotateCw,
  Server,
  CheckCircle2,
  Tv,
  RefreshCw,
  ExternalLink,
  PictureInPicture2,
  SlidersHorizontal,
  Headphones,
  Activity,
  Languages,
  AudioWaveform,
  Shield,
} from 'lucide-react';
import { BroadcastItem } from '../types/broadcast';
import ChannelLogoAvatar from './ChannelLogoAvatar';

export type AudioEqPreset = 'STANDARD' | 'VOICE_CLARITY' | 'NIGHT_MODE';

const connectedAudioGraphs = new WeakMap<
  HTMLVideoElement,
  {
    ctx: AudioContext;
    gainNode: GainNode;
    filterNode: BiquadFilterNode;
    compressorNode: DynamicsCompressorNode;
  }
>();

interface UniversalVideoPlayerProps {
  channel: BroadcastItem;
  isMuted: boolean;
  isPlaying: boolean;
  isAudioOnly?: boolean;
  timeshiftOffset: number;
  maxBufferSeconds: number;
  isTimeshiftAllowed: boolean;
  onTogglePlayPause: () => void;
  onToggleMute: () => void;
  onToggleAudioOnly?: () => void;
  onRewind: (seconds: number) => void;
  onForward: (seconds: number) => void;
  onJumpToLive: () => void;
  onSwitchChannel: (delta: number) => void;
  onFullscreenToggle: () => void;
  isFullscreen: boolean;
}

export type StreamCandidateType = 'youtube' | 'youtube-live' | 'hls' | 'direct' | 'canvas';

export interface StreamCandidate {
  label: string;
  url: string;
  type: StreamCandidateType;
  isLiveFeed?: boolean;
}

export default function UniversalVideoPlayer({
  channel,
  isMuted,
  isPlaying,
  isAudioOnly = false,
  timeshiftOffset: _timeshiftOffset,
  isTimeshiftAllowed: _isTimeshiftAllowed,
  onTogglePlayPause: _onTogglePlayPause,
  onToggleMute,
  onToggleAudioOnly,
  onRewind,
  onForward,
  onJumpToLive,
  onSwitchChannel,
  onFullscreenToggle,
  isFullscreen,
}: UniversalVideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const lastTapRef = useRef<{ x: number; time: number } | null>(null);
  const osdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recoveryRef = useRef<{ networkRetries: number; mediaRetries: number }>({
    networkRetries: 0,
    mediaRetries: 0,
  });

  const [sourceIndex, setSourceIndex] = useState<number>(0);
  const [failedIndices, setFailedIndices] = useState<number[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [showOsd, setShowOsd] = useState<boolean>(false);
  const [showSourceMenu, setShowSourceMenu] = useState<boolean>(false);
  const [showQualityMenu, setShowQualityMenu] = useState<boolean>(false);
  const [showStatsPopover, setShowStatsPopover] = useState<boolean>(false);
  const [showAudioMenu, setShowAudioMenu] = useState<boolean>(false);
  const [audioBoostGain, setAudioBoostGain] = useState<number>(1);
  const [eqPreset, setEqPreset] = useState<AudioEqPreset>('STANDARD');
  const [useCorsRelay, setUseCorsRelay] = useState<boolean>(false);
  const [doubleTapFeedback, setDoubleTapFeedback] = useState<'left' | 'right' | null>(null);
  const [refreshKey, setRefreshKey] = useState<number>(0);
  const [syncFeedback, setSyncFeedback] = useState<string | null>(null);
  const [isPipActive, setIsPipActive] = useState<boolean>(false);
  const [hlsLevels, setHlsLevels] = useState<
    Array<{ index: number; label: string; height: number; bitrate: number }>
  >([]);
  const [selectedQuality, setSelectedQuality] = useState<number>(-1);
  const [activeAutoLevel, setActiveAutoLevel] = useState<number>(-1);
  const [audioTracks, setAudioTracks] = useState<
    Array<{ id: number; name: string; lang?: string }>
  >([]);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number>(0);
  const [streamStats, setStreamStats] = useState<{
    resolution: string;
    bitrateKbps: number;
    latencySec: number;
  }>({ resolution: 'Auto', bitrateKbps: 0, latencySec: 0 });

  const getYouTubeId = useCallback((urlOrId?: string): string | null => {
    if (!urlOrId) return null;
    if (/^[a-zA-Z0-9_-]{11}$/.test(urlOrId)) return urlOrId;
    const match = urlOrId.match(
      /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/
    );
    return match ? match[1] : null;
  }, []);

  // Build accurate, channel-authentic stream candidates respecting streamType
  const streamCandidates = React.useMemo(() => {
    const list: StreamCandidate[] = [];
    const addUnique = (cand: StreamCandidate) => {
      if (!cand.url) return;
      if (!list.some((existing) => existing.url === cand.url && existing.type === cand.type)) {
        list.push(cand);
      }
    };

    const isDirectVideoFile =
      channel.videoUrl?.startsWith('/uploads/') ||
      /\.(mp4|webm|mov)(\?|$)/i.test(channel.videoUrl || '');

    // 1. Direct uploaded or MP4/WebM video (AI-approved user uploads)
    if (isDirectVideoFile || channel.streamType === 'direct' || channel.streamType === 'mp4') {
      if (channel.videoUrl && !channel.videoUrl.includes('.m3u8') && !getYouTubeId(channel.videoUrl)) {
        addUnique({
          label: 'Primary Feed · Verified Video',
          url: channel.videoUrl,
          type: 'direct',
          isLiveFeed: Boolean(channel.isLive),
        });
      }
    }

    // 2. If channel is configured primarily as HLS, prioritize its genuine HLS stream first
    if (channel.streamType === 'hls') {
      if (channel.hlsUrl && channel.hlsUrl.startsWith('http')) {
        addUnique({
          label: `Feed ${list.length + 1} · Official HLS Live`,
          url: channel.hlsUrl,
          type: 'hls',
          isLiveFeed: true,
        });
      }
      if (channel.videoUrl && channel.videoUrl.includes('.m3u8')) {
        addUnique({
          label: `Feed ${list.length + 1} · Primary HLS`,
          url: channel.videoUrl,
          type: 'hls',
          isLiveFeed: true,
        });
      }
      if (channel.backupStreams && channel.backupStreams.length > 0) {
        channel.backupStreams.forEach((bUrl, idx) => {
          if (bUrl.startsWith('http')) {
            addUnique({
              label: `Feed ${list.length + 1} · Backup HLS ${idx + 1}`,
              url: bUrl,
              type: bUrl.includes('.m3u8') ? 'hls' : 'direct',
              isLiveFeed: true,
            });
          }
        });
      }
    }

    // 3. Official YouTube Live Channel Stream & Verified YouTube Video IDs for this specific channel
    const primaryYt = getYouTubeId(channel.youtubeId) || getYouTubeId(channel.videoUrl);
    if (
      channel.youtubeChannelId &&
      channel.youtubeChannelId.startsWith('UC') &&
      (channel.category === 'LIVE_NEWS' || channel.category === 'NEWS') &&
      channel.streamType === 'youtube'
    ) {
      addUnique({
        label: `Feed ${list.length + 1} · Official 24/7 Live Desk`,
        url: channel.youtubeChannelId,
        type: 'youtube-live',
        isLiveFeed: true,
      });
    }

    if (primaryYt) {
      addUnique({
        label: `Feed ${list.length + 1} · Verified Broadcast`,
        url: primaryYt,
        type: 'youtube',
        isLiveFeed: channel.isLive ?? false,
      });
    }

    if (
      channel.youtubeChannelId &&
      channel.youtubeChannelId.startsWith('UC') &&
      !list.some((c) => c.type === 'youtube-live')
    ) {
      addUnique({
        label: `Feed ${list.length + 1} · Network Live Channel`,
        url: channel.youtubeChannelId,
        type: 'youtube-live',
        isLiveFeed: true,
      });
    }

    if (channel.backupYoutubeIds && channel.backupYoutubeIds.length > 0) {
      channel.backupYoutubeIds.forEach((id, idx) => {
        const cleanId = getYouTubeId(id);
        if (cleanId) {
          addUnique({
            label: `Feed ${list.length + 1} · Alternate Dispatch ${idx + 1}`,
            url: cleanId,
            type: 'youtube',
          });
        }
      });
    }

    // 4. Secondary HLS / Backup streams if not already added
    if (channel.hlsUrl && channel.hlsUrl.startsWith('http')) {
      addUnique({
        label: `Feed ${list.length + 1} · HLS Stream`,
        url: channel.hlsUrl,
        type: 'hls',
        isLiveFeed: true,
      });
    }
    if (channel.videoUrl && channel.videoUrl.startsWith('http') && channel.videoUrl.includes('.m3u8')) {
      addUnique({
        label: `Feed ${list.length + 1} · Direct M3U8`,
        url: channel.videoUrl,
        type: 'hls',
        isLiveFeed: true,
      });
    }
    if (channel.backupStreams && channel.backupStreams.length > 0) {
      channel.backupStreams.forEach((bUrl, idx) => {
        if (bUrl.startsWith('http')) {
          addUnique({
            label: `Feed ${list.length + 1} · Mirror Stream ${idx + 1}`,
            url: bUrl,
            type: bUrl.includes('.m3u8') ? 'hls' : 'direct',
          });
        }
      });
    }

    // 4b. Same-origin HLS Relay Proxy failover for CORS-restricted public streams
    const firstHttpsHls = list.find(
      (c) => c.type === 'hls' && c.url.startsWith('https://')
    );
    if (firstHttpsHls) {
      addUnique({
        label: `Feed ${list.length + 1} · Bengal TV Proxy Relay`,
        url: `/api/hls-proxy?url=${encodeURIComponent(firstHttpsHls.url)}`,
        type: 'hls',
        isLiveFeed: true,
      });
    }

    // 5. Studio Standby Canvas if all external networks are unreachable
    if (list.length === 0) {
      list.push({
        label: 'Bengal TV Studio Standby Carrier',
        url: 'canvas-simulator',
        type: 'canvas',
      });
    }

    return list;
  }, [channel, getYouTubeId]);

  const currentCandidate: StreamCandidate =
    streamCandidates[sourceIndex] || {
      label: 'Bengal TV Studio Standby Carrier',
      url: 'canvas-simulator',
      type: 'canvas',
    };

  const isPlayingRef = useRef<boolean>(isPlaying);
  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    setSourceIndex(0);
    setFailedIndices([]);
    setIsLoading(true);
    setShowSourceMenu(false);
    setShowQualityMenu(false);
    setShowAudioMenu(false);
    setUseCorsRelay(false);
    setHlsLevels([]);
    setSelectedQuality(-1);
    setActiveAutoLevel(-1);
    setAudioTracks([]);
    setSelectedAudioTrack(0);
    setStreamStats({ resolution: 'Auto', bitrateKbps: 0, latencySec: 0 });
    recoveryRef.current = { networkRetries: 0, mediaRetries: 0 };
  }, [channel.id, channel.videoUrl]);

  const needsAudioProcessing = audioBoostGain > 1.01 || eqPreset !== 'STANDARD';
  const resolvedMediaUrl = React.useMemo(() => {
    if (
      currentCandidate.type === 'hls' &&
      currentCandidate.url.startsWith('https://') &&
      (useCorsRelay || needsAudioProcessing)
    ) {
      return `/api/hls-proxy?url=${encodeURIComponent(currentCandidate.url)}`;
    }
    return currentCandidate.url;
  }, [currentCandidate.type, currentCandidate.url, useCorsRelay, needsAudioProcessing]);

  const isSameOriginMedia =
    resolvedMediaUrl.startsWith('/uploads/') || resolvedMediaUrl.startsWith('/api/hls-proxy');

  useEffect(() => {
    recoveryRef.current = { networkRetries: 0, mediaRetries: 0 };
  }, [sourceIndex, refreshKey]);

  const handleNextCandidate = useCallback(() => {
    setFailedIndices((prev) => (prev.includes(sourceIndex) ? prev : [...prev, sourceIndex]));
    setSourceIndex((prev) => {
      if (prev >= streamCandidates.length) return prev;
      return prev + 1;
    });
  }, [sourceIndex, streamCandidates.length]);

  useEffect(() => {
    if (sourceIndex >= streamCandidates.length) {
      setIsLoading(false);
    }
  }, [sourceIndex, streamCandidates.length]);

  const triggerOsd = useCallback(() => {
    setShowOsd(true);
    if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    osdTimerRef.current = setTimeout(() => {
      setShowOsd(false);
    }, 2800);
  }, []);

  useEffect(() => {
    triggerOsd();
    return () => {
      if (osdTimerRef.current) clearTimeout(osdTimerRef.current);
    };
  }, [channel.id, triggerOsd]);

  const handleRealtimeRefresh = () => {
    if (sourceIndex >= streamCandidates.length) {
      setSourceIndex(0);
    }
    setIsLoading(true);
    setRefreshKey((prev) => prev + 1);
    setSyncFeedback('Live broadcast stream synchronized');
    setTimeout(() => setSyncFeedback(null), 2000);
    onJumpToLive();
  };

  // Automatic YouTube error failover
  useEffect(() => {
    const handleMessage = (e: MessageEvent) => {
      try {
        let data = e.data;
        if (typeof data === 'string') {
          data = JSON.parse(data);
        }
        if (
          data &&
          (data.event === 'onError' ||
            (typeof data.info === 'number' && [2, 5, 100, 101, 150].includes(data.info)))
        ) {
          handleNextCandidate();
        }
      } catch {}
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [handleNextCandidate]);

  // Watchdog spinner timeout
  useEffect(() => {
    if (!isLoading) return;
    const timer = setTimeout(() => {
      setIsLoading(false);
    }, 4500);
    return () => clearTimeout(timer);
  }, [isLoading, sourceIndex, refreshKey]);

  // Sync Mute/Volume to YouTube iframe
  useEffect(() => {
    const isYt = currentCandidate.type === 'youtube' || currentCandidate.type === 'youtube-live';
    if (isYt && iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.postMessage(
          JSON.stringify({
            event: 'command',
            func: isMuted ? 'mute' : 'unMute',
            args: [],
          }),
          '*'
        );
        if (!isMuted) {
          iframeRef.current.contentWindow.postMessage(
            JSON.stringify({
              event: 'command',
              func: 'setVolume',
              args: [100],
            }),
            '*'
          );
        }
      } catch {}
    }
  }, [isMuted, currentCandidate, refreshKey]);

  // Sync Play/Pause to YouTube & HTML5 video
  useEffect(() => {
    const isYt = currentCandidate.type === 'youtube' || currentCandidate.type === 'youtube-live';
    if (isYt && iframeRef.current?.contentWindow) {
      try {
        iframeRef.current.contentWindow.postMessage(
          JSON.stringify({
            event: 'command',
            func: isPlaying ? 'playVideo' : 'pauseVideo',
            args: [],
          }),
          '*'
        );
      } catch {}
    } else if (videoRef.current) {
      if (isPlaying) {
        videoRef.current.play().catch(() => {});
      } else {
        videoRef.current.pause();
      }
    }
  }, [isPlaying, currentCandidate]);

  // HLS.js & Native HTML5 Video Engine
  useEffect(() => {
    const video = videoRef.current;
    if (!video || (currentCandidate.type !== 'hls' && currentCandidate.type !== 'direct')) return;

    let cancelled = false;
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    setIsLoading(true);
    setHlsLevels([]);
    setAudioTracks([]);

    if (currentCandidate.type === 'hls' && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
        backBufferLength: 60,
      });
      hlsRef.current = hls;

      hls.loadSource(resolvedMediaUrl);
      hls.attachMedia(video);

      hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
        if (cancelled) return;
        recoveryRef.current = { networkRetries: 0, mediaRetries: 0 };
        setIsLoading(false);

        const parsedLevels = (data.levels || [])
          .map((lvl, idx) => ({
            index: idx,
            height: lvl.height || 0,
            bitrate: lvl.bitrate || 0,
            label: lvl.height
              ? `${lvl.height}p`
              : lvl.bitrate
              ? `${Math.round(lvl.bitrate / 1000)} kbps`
              : `Stream ${idx + 1}`,
          }))
          .sort((a, b) => b.height - a.height || b.bitrate - a.bitrate);
        setHlsLevels(parsedLevels);
        setSelectedQuality(-1);

        if (Array.isArray(hls.audioTracks) && hls.audioTracks.length > 0) {
          setAudioTracks(
            hls.audioTracks.map((t, i) => ({
              id: typeof t.id === 'number' ? t.id : i,
              name: t.name || t.lang || `Audio ${i + 1}`,
              lang: t.lang,
            }))
          );
          setSelectedAudioTrack(hls.audioTrack >= 0 ? hls.audioTrack : 0);
        }

        if (isPlayingRef.current) {
          video.play().catch(() => {});
        }
      });

      hls.on(Hls.Events.LEVEL_SWITCHED, (_evt, data) => {
        if (cancelled) return;
        setActiveAutoLevel(data.level);
      });

      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, (_evt, data) => {
        if (cancelled) return;
        setSelectedAudioTrack(data.id);
      });

      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (cancelled || !data.fatal) return;

        if (
          data.type === Hls.ErrorTypes.NETWORK_ERROR &&
          recoveryRef.current.networkRetries < 2
        ) {
          recoveryRef.current.networkRetries += 1;
          hls.startLoad();
          return;
        }

        if (
          data.type === Hls.ErrorTypes.MEDIA_ERROR &&
          recoveryRef.current.mediaRetries < 2
        ) {
          recoveryRef.current.mediaRetries += 1;
          if (recoveryRef.current.mediaRetries === 2) {
            hls.swapAudioCodec();
          }
          hls.recoverMediaError();
          return;
        }

        handleNextCandidate();
      });
    } else {
      video.src = resolvedMediaUrl;
      video.onloadeddata = () => {
        if (cancelled) return;
        setIsLoading(false);
        if (isPlayingRef.current) {
          video.play().catch(() => {});
        }
      };
      video.onerror = () => {
        if (!cancelled) {
          handleNextCandidate();
        }
      };
    }

    return () => {
      cancelled = true;
      video.onloadeddata = null;
      video.onerror = null;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [resolvedMediaUrl, currentCandidate.type, handleNextCandidate, refreshKey]);

  const resumeConnectedAudio = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    const graph = connectedAudioGraphs.get(video);
    if (graph && graph.ctx.state === 'suspended') {
      graph.ctx.resume().catch(() => {});
    }
  }, []);

  // Web Audio API Equalizer & 200% Volume Booster (CORS-safe same-origin streams)
  useEffect(() => {
    const video = videoRef.current;
    if (
      !video ||
      !isSameOriginMedia ||
      (currentCandidate.type !== 'hls' && currentCandidate.type !== 'direct')
    ) {
      return;
    }

    const existing = connectedAudioGraphs.get(video);
    if (!existing && !needsAudioProcessing) return;

    try {
      let graph = existing;
      if (!graph) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(video);
        const filterNode = ctx.createBiquadFilter();
        const compressorNode = ctx.createDynamicsCompressor();
        const gainNode = ctx.createGain();
        source.connect(filterNode);
        filterNode.connect(compressorNode);
        compressorNode.connect(gainNode);
        gainNode.connect(ctx.destination);
        graph = { ctx, gainNode, filterNode, compressorNode };
        connectedAudioGraphs.set(video, graph);
      }

      if (graph.ctx.state === 'suspended' && !isMuted) {
        graph.ctx.resume().catch(() => {});
      }

      graph.gainNode.gain.setTargetAtTime(audioBoostGain, graph.ctx.currentTime, 0.05);

      if (eqPreset === 'VOICE_CLARITY') {
        graph.filterNode.type = 'peaking';
        graph.filterNode.frequency.setTargetAtTime(2200, graph.ctx.currentTime, 0.05);
        graph.filterNode.Q.setTargetAtTime(1.1, graph.ctx.currentTime, 0.05);
        graph.filterNode.gain.setTargetAtTime(6.5, graph.ctx.currentTime, 0.05);
        graph.compressorNode.threshold.setTargetAtTime(-16, graph.ctx.currentTime, 0.05);
        graph.compressorNode.ratio.setTargetAtTime(3, graph.ctx.currentTime, 0.05);
      } else if (eqPreset === 'NIGHT_MODE') {
        graph.filterNode.type = 'lowshelf';
        graph.filterNode.frequency.setTargetAtTime(160, graph.ctx.currentTime, 0.05);
        graph.filterNode.gain.setTargetAtTime(-5, graph.ctx.currentTime, 0.05);
        graph.compressorNode.threshold.setTargetAtTime(-28, graph.ctx.currentTime, 0.05);
        graph.compressorNode.ratio.setTargetAtTime(8, graph.ctx.currentTime, 0.05);
      } else {
        graph.filterNode.type = 'peaking';
        graph.filterNode.gain.setTargetAtTime(0, graph.ctx.currentTime, 0.05);
        graph.compressorNode.threshold.setTargetAtTime(-4, graph.ctx.currentTime, 0.05);
        graph.compressorNode.ratio.setTargetAtTime(1.2, graph.ctx.currentTime, 0.05);
      }
    } catch {
      // Fail gracefully if browser AudioContext is restricted
    }
  }, [
    isSameOriginMedia,
    currentCandidate.type,
    needsAudioProcessing,
    audioBoostGain,
    eqPreset,
    isMuted,
    resolvedMediaUrl,
  ]);

  // Apply adaptive quality or Data Saver level selection
  const handleSelectQuality = useCallback((levelIndex: number) => {
    setSelectedQuality(levelIndex);
    setShowQualityMenu(false);
    if (hlsRef.current) {
      hlsRef.current.currentLevel = levelIndex;
    }
  }, []);

  const handleSelectAudioTrack = useCallback((trackId: number) => {
    setSelectedAudioTrack(trackId);
    setShowQualityMenu(false);
    if (hlsRef.current) {
      hlsRef.current.audioTrack = trackId;
    }
  }, []);

  // Audio-Only bandwidth optimization: automatically step down HLS video bitrate while keeping audio active
  useEffect(() => {
    const hls = hlsRef.current;
    if (!hls || hlsLevels.length === 0) return;
    if (isAudioOnly) {
      const lowest = hlsLevels[hlsLevels.length - 1];
      if (lowest) {
        hls.currentLevel = lowest.index;
      }
    } else if (selectedQuality === -1) {
      hls.currentLevel = -1;
    }
  }, [isAudioOnly, hlsLevels, selectedQuality]);

  // Lightweight 2s stream telemetry update when Stats popover or Quality badge is open
  useEffect(() => {
    if (!showStatsPopover && !showQualityMenu) return;
    const updateStats = () => {
      const video = videoRef.current;
      const hls = hlsRef.current;
      const width = video?.videoWidth || 0;
      const height = video?.videoHeight || 0;
      const activeLvl =
        hls && activeAutoLevel >= 0 ? hls.levels?.[activeAutoLevel] : undefined;
      const bitrateKbps = activeLvl?.bitrate
        ? Math.round(activeLvl.bitrate / 1000)
        : hls?.bandwidthEstimate
        ? Math.round(hls.bandwidthEstimate / 1000)
        : 0;
      const latencySec = hls?.latency ? Number(hls.latency.toFixed(1)) : 0;

      setStreamStats({
        resolution: width && height ? `${width}×${height}` : activeLvl?.height ? `${activeLvl.height}p` : 'Adaptive',
        bitrateKbps,
        latencySec,
      });
    };

    updateStats();
    const timer = setInterval(updateStats, 2000);
    return () => clearInterval(timer);
  }, [showStatsPopover, showQualityMenu, activeAutoLevel]);

  // Playback Freeze & Stall Auto-Failover Watchdog for HLS/Direct Streams
  useEffect(() => {
    if (
      (currentCandidate.type !== 'hls' && currentCandidate.type !== 'direct') ||
      !isPlaying
    ) {
      return;
    }

    let lastTime = videoRef.current?.currentTime ?? 0;
    let stallTicks = 0;

    const timer = setInterval(() => {
      const video = videoRef.current;
      if (!video || !isPlayingRef.current) return;

      const currentTime = video.currentTime;
      const isFrozen =
        !video.ended &&
        (video.readyState < 2 || (Math.abs(currentTime - lastTime) < 0.05 && !video.paused));

      if (isFrozen) {
        stallTicks += 1;
        if (stallTicks === 3 && hlsRef.current) {
          hlsRef.current.startLoad(-1);
        } else if (stallTicks >= 5) {
          handleNextCandidate();
        }
      } else {
        stallTicks = 0;
      }
      lastTime = currentTime;
    }, 3000);

    return () => clearInterval(timer);
  }, [currentCandidate.type, currentCandidate.url, isPlaying, handleNextCandidate, refreshKey]);

  // Keep Picture-in-Picture state synchronized with browser events
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onEnter = () => setIsPipActive(true);
    const onLeave = () => setIsPipActive(false);
    video.addEventListener('enterpictureinpicture', onEnter);
    video.addEventListener('leavepictureinpicture', onLeave);
    return () => {
      video.removeEventListener('enterpictureinpicture', onEnter);
      video.removeEventListener('leavepictureinpicture', onLeave);
    };
  }, [currentCandidate.url, currentCandidate.type]);

  const handleTogglePip = async () => {
    const video = videoRef.current;
    if (!video || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore browser gesture/policy errors cleanly
    }
  };

  // Studio Standby Canvas Fallback (Draws official Bengal TV emblem)
  useEffect(() => {
    if (currentCandidate.type !== 'canvas') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId: number;
    let frame = 0;

    const render = () => {
      frame++;
      const w = canvas.width;
      const h = canvas.height;

      const bg = ctx.createLinearGradient(0, 0, w, h);
      bg.addColorStop(0, '#000000');
      bg.addColorStop(1, '#0A0A0C');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.translate(w / 2, h / 2 - 36);
      for (let i = 0; i < 3; i++) {
        const radius = (frame * 1.1 + i * 65) % 200;
        ctx.beginPath();
        ctx.arc(0, 0, radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(0, 102, 204, ${Math.max(0, 0.35 - radius / 200)})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();

      ctx.fillStyle = '#141416';
      ctx.fillRect(40, h - 104, w - 80, 68);
      ctx.strokeStyle = '#2C2C2E';
      ctx.lineWidth = 1;
      ctx.strokeRect(40, h - 104, w - 80, 68);

      ctx.font = 'bold 20px -apple-system, BlinkMacSystemFont, "Hind Siliguri", sans-serif';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(channel.title, 60, h - 68);

      ctx.font = '13px "JetBrains Mono", monospace';
      ctx.fillStyle = '#A1A1A6';
      ctx.fillText(`CH ${channel.channelNumber || '100'} · ${channel.categoryLabel || 'LIVE'}`, 60, h - 46);

      animId = requestAnimationFrame(render);
    };

    render();
    setIsLoading(false);
    return () => cancelAnimationFrame(animId);
  }, [currentCandidate.type, channel]);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      touchStartRef.current = { x: touch.clientX, y: touch.clientY, time: Date.now() };
    }
    triggerOsd();
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const touch = e.changedTouches[0];
    const deltaX = touch.clientX - touchStartRef.current.x;
    const deltaY = touch.clientY - touchStartRef.current.y;
    const deltaTime = Date.now() - touchStartRef.current.time;

    if (Math.abs(deltaX) > 60 && Math.abs(deltaY) < 50 && deltaTime < 400) {
      onSwitchChannel(deltaX > 0 ? -1 : 1);
      touchStartRef.current = null;
      return;
    }

    const now = Date.now();
    const tapX = touch.clientX;
    const screenWidth = window.innerWidth;

    if (
      lastTapRef.current &&
      now - lastTapRef.current.time < 320 &&
      Math.abs(tapX - lastTapRef.current.x) < 50
    ) {
      if (tapX < screenWidth / 2) {
        onRewind(10);
        setDoubleTapFeedback('left');
        setTimeout(() => setDoubleTapFeedback(null), 800);
      } else {
        onForward(10);
        setDoubleTapFeedback('right');
        setTimeout(() => setDoubleTapFeedback(null), 800);
      }
      lastTapRef.current = null;
    } else {
      lastTapRef.current = { x: tapX, time: now };
    }

    touchStartRef.current = null;
  };

  const getExternalLink = () => {
    if (currentCandidate.type === 'youtube-live') {
      return `https://www.youtube.com/channel/${currentCandidate.url}/live`;
    }
    if (currentCandidate.type === 'youtube') {
      return `https://www.youtube.com/watch?v=${currentCandidate.url}`;
    }
    return currentCandidate.url;
  };

  const handlePlayerContainerClick = () => {
    triggerOsd();
    resumeConnectedAudio();
    if (isMuted) {
      onToggleMute();
    }
  };

  const playerOrigin = typeof window !== 'undefined' ? encodeURIComponent(window.location.origin) : '';

  return (
    <div
      className="relative w-full h-full bg-[#0A0A0C] flex items-center justify-center overflow-hidden select-none cursor-pointer"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onMouseMove={triggerOsd}
      onClick={handlePlayerContainerClick}
    >
      {/* 1. YouTube Live 24/7 Engine */}
      {currentCandidate.type === 'youtube-live' && (
        <iframe
          ref={iframeRef}
          key={`ytlive-${channel.id}-${currentCandidate.url}-${refreshKey}`}
          src={`https://www.youtube.com/embed/live_stream?channel=${currentCandidate.url}&autoplay=1&mute=${isMuted ? 1 : 0}&enablejsapi=1&playsinline=1&rel=0&modestbranding=1${playerOrigin ? `&origin=${playerOrigin}` : ''}`}
          title={channel.title}
          className="w-full h-full border-0 pointer-events-auto"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="no-referrer-when-downgrade"
          allowFullScreen
          onLoad={() => setIsLoading(false)}
        />
      )}

      {/* 2. YouTube Video Engine */}
      {currentCandidate.type === 'youtube' && (
        <iframe
          ref={iframeRef}
          key={`yt-${channel.id}-${currentCandidate.url}-${refreshKey}`}
          src={`https://www.youtube.com/embed/${currentCandidate.url}?autoplay=1&mute=${isMuted ? 1 : 0}&enablejsapi=1&playsinline=1&rel=0&loop=1&playlist=${currentCandidate.url}&modestbranding=1${playerOrigin ? `&origin=${playerOrigin}` : ''}`}
          title={channel.title}
          className="w-full h-full border-0 pointer-events-auto"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="no-referrer-when-downgrade"
          allowFullScreen
          onLoad={() => setIsLoading(false)}
        />
      )}

      {/* 3. HTML5 Video Player Engine (HLS / Direct Uploaded Video) */}
      {(currentCandidate.type === 'hls' || currentCandidate.type === 'direct') && (
        <video
          ref={videoRef}
          key={`video-${channel.id}-${isSameOriginMedia ? 'proxy' : 'ext'}-${refreshKey}`}
          crossOrigin={isSameOriginMedia ? 'anonymous' : undefined}
          playsInline
          autoPlay
          muted={isMuted}
          controls={currentCandidate.type === 'direct'}
          loop
          className="w-full h-full object-contain"
        />
      )}

      {/* 4. Studio Canvas Engine */}
      {currentCandidate.type === 'canvas' && (
        <canvas
          ref={canvasRef}
          width={1280}
          height={720}
          className="w-full h-full object-contain"
        />
      )}

      {/* 5. Sync Toast */}
      {syncFeedback && (
        <div className="absolute top-14 left-1/2 -translate-x-1/2 z-50 bg-black/80 backdrop-blur-md border border-white/15 text-white px-4 py-2 rounded-full text-xs font-semibold shadow-xl flex items-center gap-2 pointer-events-none">
          <CheckCircle2 size={14} className="text-[#30D158]" />
          <span>{syncFeedback}</span>
        </div>
      )}

      {/* 7. Double Tap Feedback */}
      {doubleTapFeedback === 'left' && (
        <div className="absolute left-8 top-1/2 -translate-y-1/2 z-40 bg-black/75 backdrop-blur-md border border-white/15 text-white px-4 py-2 rounded-full flex items-center gap-2 shadow-lg pointer-events-none">
          <RotateCcw size={16} />
          <span className="font-bold font-mono text-xs tabular-nums">-10s</span>
        </div>
      )}
      {doubleTapFeedback === 'right' && (
        <div className="absolute right-8 top-1/2 -translate-y-1/2 z-40 bg-black/75 backdrop-blur-md border border-white/15 text-white px-4 py-2 rounded-full flex items-center gap-2 shadow-lg pointer-events-none">
          <RotateCw size={16} />
          <span className="font-bold font-mono text-xs tabular-nums">+10s</span>
        </div>
      )}

      {/* 8. Minimal Loading Indicator */}
      {isLoading && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-black/45 backdrop-blur-xs pointer-events-none">
          <div className="w-9 h-9 border-2 border-white/80 border-t-transparent rounded-full animate-spin mb-2.5" />
          <span className="text-xs font-medium text-white/95 px-4 text-center">
            Connecting {channel.title}...
          </span>
        </div>
      )}

      {/* Audio-Only Radio / Commute Overlay */}
      {isAudioOnly && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-15 bg-gradient-to-br from-[#0B0D14] via-[#090B10] to-[#050507] flex flex-col items-center justify-center p-6 text-center"
        >
          <div className="relative mb-4">
            <div className="absolute -inset-3 rounded-full bg-[#0066CC]/20 blur-xl animate-pulse" />
            <ChannelLogoAvatar
              channel={channel}
              size="lg"
              className="relative w-20 h-20 ring-2 ring-[#3390EC]/45 shadow-2xl"
            />
          </div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-[11px] font-semibold text-[#30D158] mb-2">
            <Headphones size={12} />
            <span>Audio-Only Radio Mode · Data Saver</span>
          </div>
          <h3 className="text-base sm:text-lg font-bold text-white max-w-md truncate">
            {channel.title}
          </h3>
          <p className="text-xs text-[#8E8E93] mt-1 max-w-md truncate">
            {channel.currentProgramTitle || channel.sourceNetwork}
          </p>
          {onToggleAudioOnly && (
            <button
              type="button"
              onClick={onToggleAudioOnly}
              className="mt-5 px-4 py-2 rounded-full bg-[#0066CC] hover:bg-[#0A84FF] text-white text-xs font-semibold cursor-pointer shadow-lg transition-colors"
            >
              Return to Video
            </button>
          )}
        </div>
      )}

      {/* 9. Top Studio OSD Controls */}
      <div
        className={`absolute top-3 inset-x-3 z-30 flex items-center justify-between pointer-events-auto transition-opacity duration-300 ${
          showOsd ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 px-3 py-1 bg-black/65 backdrop-blur-md border border-white/15 rounded-full shadow-lg">
            <span className="w-2 h-2 rounded-full bg-[#FF453A] animate-live-pulse" />
            <span className="text-[11px] font-bold tracking-wide text-white">
              {channel.isLive === false ? 'VERIFIED' : 'LIVE'}
            </span>
            <span className="text-white/40">·</span>
            <span className="text-[11px] text-white/80 font-mono tabular-nums font-semibold">
              CH {channel.channelNumber || '100'}
            </span>
          </div>

          {streamCandidates.length > 1 && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowSourceMenu((prev) => !prev);
                  setShowQualityMenu(false);
                  setShowStatsPopover(false);
                  setShowAudioMenu(false);
                }}
                className="px-3 py-1 bg-black/65 hover:bg-black/85 backdrop-blur-md border border-white/15 rounded-full text-[11px] font-medium text-white flex items-center gap-1.5 cursor-pointer shadow-lg whitespace-nowrap transition-colors"
              >
                <Server size={12} className="text-[#3390EC] shrink-0" />
                <span className="truncate max-w-[160px]">{currentCandidate.label}</span>
              </button>

              {showSourceMenu && (
                <div className="absolute left-0 top-full mt-1.5 w-64 bg-[#141418]/95 border border-white/15 rounded-2xl shadow-2xl p-1.5 z-50 text-xs backdrop-blur-xl">
                  {streamCandidates.map((src, idx) => (
                    <button
                      key={`cand-${idx}`}
                      type="button"
                      onClick={() => {
                        setSourceIndex(idx);
                        setShowSourceMenu(false);
                        setIsLoading(true);
                      }}
                      className={`w-full text-left px-3 py-2 rounded-xl flex items-center justify-between text-xs transition-colors cursor-pointer ${
                        sourceIndex === idx
                          ? 'bg-[#0066CC]/25 text-[#3898FF] font-semibold'
                          : 'text-white/90 hover:bg-white/10'
                      }`}
                    >
                      <div className="flex items-center gap-2 truncate">
                        <Tv
                          size={12}
                          className={
                            sourceIndex === idx
                              ? 'text-[#3898FF]'
                              : failedIndices.includes(idx)
                              ? 'text-[#FF453A]'
                              : 'text-white/60'
                          }
                        />
                        <span className="truncate">{src.label}</span>
                      </div>
                      {sourceIndex === idx ? (
                        <CheckCircle2 size={13} className="text-[#3898FF] shrink-0" />
                      ) : failedIndices.includes(idx) ? (
                        <span className="text-[10px] font-medium text-[#FF453A] shrink-0">
                          Offline
                        </span>
                      ) : null}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Adaptive Quality & Audio Track Switcher (HLS Streams) */}
          {currentCandidate.type === 'hls' && (hlsLevels.length > 0 || audioTracks.length > 1) && (
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setShowQualityMenu((prev) => !prev);
                  setShowSourceMenu(false);
                  setShowStatsPopover(false);
                  setShowAudioMenu(false);
                }}
                className="px-3 py-1 bg-black/65 hover:bg-black/85 backdrop-blur-md border border-white/15 rounded-full text-[11px] font-medium text-white flex items-center gap-1.5 cursor-pointer shadow-lg whitespace-nowrap transition-colors"
                title="Video Quality & Audio Track"
              >
                <SlidersHorizontal size={11} className="text-[#30D158]" />
                <span>
                  {selectedQuality === -1
                    ? activeAutoLevel >= 0 && hlsLevels.find((l) => l.index === activeAutoLevel)
                      ? `Auto (${hlsLevels.find((l) => l.index === activeAutoLevel)?.label})`
                      : 'Auto HD'
                    : hlsLevels.find((l) => l.index === selectedQuality)?.label || 'Quality'}
                </span>
              </button>

              {showQualityMenu && (
                <div className="absolute left-0 top-full mt-1.5 w-56 bg-[#141418]/95 border border-white/15 rounded-2xl shadow-2xl p-2 z-50 text-xs backdrop-blur-xl space-y-2">
                  {hlsLevels.length > 0 && (
                    <div>
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8E8E93]">
                        Video Resolution
                      </div>
                      <button
                        type="button"
                        onClick={() => handleSelectQuality(-1)}
                        className={`w-full text-left px-3 py-1.5 rounded-xl flex items-center justify-between cursor-pointer ${
                          selectedQuality === -1
                            ? 'bg-[#0066CC]/25 text-[#3898FF] font-semibold'
                            : 'text-white/90 hover:bg-white/10'
                        }`}
                      >
                        <span>Auto (Adaptive)</span>
                        {selectedQuality === -1 && <CheckCircle2 size={12} />}
                      </button>
                      {hlsLevels.map((lvl) => (
                        <button
                          key={lvl.index}
                          type="button"
                          onClick={() => handleSelectQuality(lvl.index)}
                          className={`w-full text-left px-3 py-1.5 rounded-xl flex items-center justify-between cursor-pointer ${
                            selectedQuality === lvl.index
                              ? 'bg-[#0066CC]/25 text-[#3898FF] font-semibold'
                              : 'text-white/90 hover:bg-white/10'
                          }`}
                        >
                          <span>{lvl.label}</span>
                          <span className="text-[10px] font-mono text-[#8E8E93]">
                            {lvl.bitrate ? `${(lvl.bitrate / 1000000).toFixed(1)}M` : ''}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {audioTracks.length > 1 && (
                    <div className="pt-1.5 border-t border-white/10">
                      <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#8E8E93] flex items-center gap-1">
                        <Languages size={11} />
                        <span>Audio Track</span>
                      </div>
                      {audioTracks.map((trk) => (
                        <button
                          key={trk.id}
                          type="button"
                          onClick={() => handleSelectAudioTrack(trk.id)}
                          className={`w-full text-left px-3 py-1.5 rounded-xl flex items-center justify-between cursor-pointer ${
                            selectedAudioTrack === trk.id
                              ? 'bg-[#0066CC]/25 text-[#3898FF] font-semibold'
                              : 'text-white/90 hover:bg-white/10'
                          }`}
                        >
                          <span className="truncate">{trk.name}</span>
                          {selectedAudioTrack === trk.id && <CheckCircle2 size={12} />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleRealtimeRefresh}
            className="px-3 py-1 bg-black/65 hover:bg-black/85 text-white rounded-full border border-white/15 backdrop-blur-md text-[11px] font-medium flex items-center gap-1.5 cursor-pointer shadow-lg whitespace-nowrap transition-colors"
            title="Sync Live Edge"
          >
            <RefreshCw
              size={11}
              className={isLoading ? 'animate-spin text-[#3898FF]' : 'text-[#30D158]'}
            />
            <span className="hidden sm:inline">Sync</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 relative">
          {/* Audio Booster 200%, Equalizer & Proxy Relay */}
          <button
            type="button"
            onClick={() => {
              setShowAudioMenu((prev) => !prev);
              setShowStatsPopover(false);
              setShowSourceMenu(false);
              setShowQualityMenu(false);
            }}
            className={`px-2.5 py-1.5 rounded-full border border-white/15 backdrop-blur-md cursor-pointer shadow-lg transition-colors flex items-center gap-1 text-[11px] font-semibold ${
              showAudioMenu || needsAudioProcessing || useCorsRelay
                ? 'bg-[#0066CC] text-white'
                : 'bg-black/65 hover:bg-black/85 text-white'
            }`}
            title="200% Volume Booster, Equalizer & Relay Proxy"
          >
            <AudioWaveform size={13} />
            <span className="hidden sm:inline font-mono tabular-nums">
              {Math.round(audioBoostGain * 100)}%
            </span>
          </button>

          {showAudioMenu && (
            <div className="absolute right-0 top-full mt-2 w-64 bg-[#141418]/95 border border-white/15 rounded-2xl shadow-2xl p-3.5 z-50 text-xs backdrop-blur-xl space-y-3 text-white">
              <div className="flex items-center justify-between pb-1.5 border-b border-white/10">
                <span className="font-bold">Audio Booster & EQ</span>
                <span className="font-mono text-[#30D158] font-bold">
                  {Math.round(audioBoostGain * 100)}%
                </span>
              </div>

              {currentCandidate.type === 'hls' || currentCandidate.type === 'direct' ? (
                <>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[#8E8E93]">
                      <span>Volume Boost</span>
                      <span className="font-mono">100% – 200%</span>
                    </div>
                    <input
                      type="range"
                      min="1"
                      max="2"
                      step="0.1"
                      value={audioBoostGain}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        if (val > 1.01 && currentCandidate.type === 'hls' && currentCandidate.url.startsWith('https://')) {
                          setUseCorsRelay(true);
                        }
                        setAudioBoostGain(val);
                        resumeConnectedAudio();
                      }}
                      className="w-full accent-[#0066CC] cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[10px] uppercase tracking-wider text-[#8E8E93] font-semibold">
                      Equalizer Preset
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        { id: 'STANDARD' as const, label: 'Standard' },
                        { id: 'VOICE_CLARITY' as const, label: 'Voice' },
                        { id: 'NIGHT_MODE' as const, label: 'Night' },
                      ].map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            if (
                              preset.id !== 'STANDARD' &&
                              currentCandidate.type === 'hls' &&
                              currentCandidate.url.startsWith('https://')
                            ) {
                              setUseCorsRelay(true);
                            }
                            setEqPreset(preset.id);
                            resumeConnectedAudio();
                          }}
                          className={`py-1.5 px-2 rounded-full text-[11px] font-semibold cursor-pointer transition-colors ${
                            eqPreset === preset.id
                              ? 'bg-[#0066CC] text-white'
                              : 'bg-white/10 text-[#AEAEB2] hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {currentCandidate.type === 'hls' && (
                    currentCandidate.url.startsWith('https://') ? (
                      <button
                        type="button"
                        onClick={() => setUseCorsRelay((prev) => !prev)}
                        className={`w-full py-2 px-3 rounded-full border text-[11px] font-semibold flex items-center justify-between cursor-pointer transition-colors ${
                          useCorsRelay || needsAudioProcessing
                            ? 'bg-[#0066CC]/20 border-[#3390EC]/60 text-[#3898FF]'
                            : 'bg-white/5 border-white/10 text-[#AEAEB2] hover:text-white'
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <Shield size={12} />
                          <span>Bengal TV Stream Relay</span>
                        </span>
                        <span>{useCorsRelay || needsAudioProcessing ? 'ON' : 'OFF'}</span>
                      </button>
                    ) : (
                      <div className="w-full py-2 px-3 rounded-full border bg-[#0066CC]/20 border-[#3390EC]/60 text-[#3898FF] text-[11px] font-semibold flex items-center justify-between">
                        <span className="flex items-center gap-1.5">
                          <Shield size={12} />
                          <span>Bengal TV Stream Relay</span>
                        </span>
                        <span>ACTIVE</span>
                      </div>
                    )
                  )}
                </>
              ) : (
                <p className="text-[11px] text-[#AEAEB2] leading-relaxed">
                  200% Volume Boost &amp; Voice Equalizer apply to direct and HLS TV streams. YouTube feeds use the player&apos;s native volume control.
                </p>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setShowStatsPopover((prev) => !prev);
              setShowAudioMenu(false);
              setShowSourceMenu(false);
              setShowQualityMenu(false);
            }}
            className={`p-2 rounded-full border border-white/15 backdrop-blur-md cursor-pointer shadow-lg transition-colors ${
              showStatsPopover
                ? 'bg-[#0066CC] text-white'
                : 'bg-black/65 hover:bg-black/85 text-white'
            }`}
            title="Stream Diagnostics"
          >
            <Activity size={14} />
          </button>

          {showStatsPopover && (
            <div className="absolute right-0 top-full mt-2 w-60 bg-[#141418]/95 border border-white/15 rounded-2xl shadow-2xl p-3 z-50 text-[11px] backdrop-blur-xl space-y-1.5 text-white">
              <div className="font-bold text-xs text-white pb-1 border-b border-white/10 flex items-center justify-between">
                <span>Stream Telemetry</span>
                <span className="text-[#30D158] font-mono text-[10px]">
                  {currentCandidate.type.toUpperCase()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E8E93]">Resolution</span>
                <span className="font-mono font-semibold">{streamStats.resolution}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E8E93]">Bitrate</span>
                <span className="font-mono font-semibold">
                  {streamStats.bitrateKbps > 0
                    ? `${(streamStats.bitrateKbps / 1000).toFixed(2)} Mbps`
                    : 'Adaptive'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E8E93]">Live Latency</span>
                <span className="font-mono font-semibold">
                  {streamStats.latencySec > 0 ? `${streamStats.latencySec}s` : 'Real-Time'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#8E8E93]">Relay Proxy</span>
                <span className="font-semibold text-[#30D158]">
                  {isSameOriginMedia ? 'Active' : 'Direct'}
                </span>
              </div>
            </div>
          )}

          {onToggleAudioOnly && (
            <button
              type="button"
              onClick={onToggleAudioOnly}
              className={`p-2 rounded-full border border-white/15 backdrop-blur-md cursor-pointer shadow-lg transition-colors ${
                isAudioOnly
                  ? 'bg-[#30D158] text-black'
                  : 'bg-black/65 hover:bg-black/85 text-white'
              }`}
              title={isAudioOnly ? 'Switch back to Video' : 'Audio-Only Radio Mode'}
            >
              <Headphones size={14} />
            </button>
          )}

          {currentCandidate.url.startsWith('http') || currentCandidate.type.startsWith('youtube') ? (
            <a
              href={getExternalLink()}
              target="_blank"
              rel="noopener noreferrer"
              className="p-2 bg-black/65 hover:bg-black/85 text-white rounded-full border border-white/15 backdrop-blur-md cursor-pointer shadow-lg hidden sm:flex items-center transition-colors"
              title="Open Source Stream"
            >
              <ExternalLink size={13} />
            </a>
          ) : null}

          <button
            type="button"
            onClick={() => {
              resumeConnectedAudio();
              onToggleMute();
            }}
            className="p-2 bg-black/65 hover:bg-black/85 text-white rounded-full border border-white/15 backdrop-blur-md cursor-pointer shadow-lg transition-colors"
            title={isMuted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {isMuted ? (
              <VolumeX size={15} className="text-[#FF453A]" />
            ) : (
              <Volume2 size={15} className="text-[#30D158]" />
            )}
          </button>

          {typeof document !== 'undefined' &&
            document.pictureInPictureEnabled &&
            (currentCandidate.type === 'hls' || currentCandidate.type === 'direct') && (
              <button
                type="button"
                onClick={handleTogglePip}
                className={`p-2 rounded-full border border-white/15 backdrop-blur-md cursor-pointer shadow-lg transition-colors ${
                  isPipActive
                    ? 'bg-[#0066CC] text-white'
                    : 'bg-black/65 hover:bg-black/85 text-white'
                }`}
                title={isPipActive ? 'Exit Picture-in-Picture' : 'Picture-in-Picture'}
              >
                <PictureInPicture2 size={15} />
              </button>
            )}

          <button
            type="button"
            onClick={onFullscreenToggle}
            className="p-2 bg-black/65 hover:bg-black/85 text-white rounded-full border border-white/15 backdrop-blur-md cursor-pointer shadow-lg transition-colors"
            title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          >
            {isFullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
          </button>
        </div>
      </div>
    </div>
  );
}
