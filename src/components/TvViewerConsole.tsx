import { useState, useEffect, useRef, useCallback, useMemo, lazy, Suspense } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Radio,
  ChevronUp,
  ChevronDown,
  ListFilter,
  Search,
  Layers,
  Star,
  RotateCcw,
  RotateCw,
  Lock,
  History,
  Monitor,
  Globe,
  Upload,
  ShieldCheck,
  Undo2,
  Moon,
  LayoutGrid,
  Sparkles,
  Headphones,
  Hash,
  ShieldAlert,
  Unlock,
  X,
  Bookmark,
  BookmarkCheck,
  Signal,
  Copy,
  Trash2,
  Check,
} from 'lucide-react';
import { BroadcastItem, TimeshiftPolicy } from '../types/broadcast';
import UniversalVideoPlayer from './UniversalVideoPlayer';
import BreakingNewsTicker from './BreakingNewsTicker';
import ChannelLogoAvatar from './ChannelLogoAvatar';
import { InMemoryTimeshiftDvr, TimeshiftBufferState } from '../utils/timeshiftBuffer';

const MultiViewModal = lazy(() => import('./MultiViewModal'));

async function hashPin(pin: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const bytes = new TextEncoder().encode(`bengaltv-kids-salt:${pin}`);
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {}
  let h = 2166136261;
  for (let i = 0; i < pin.length; i++) {
    h ^= pin.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fb-${h >>> 0}`;
}

function isKidsSafeChannel(c: BroadcastItem): boolean {
  return (
    c.category === 'CARTOONS' ||
    c.category === 'CHILDREN' ||
    c.category === 'EDUCATION' ||
    c.category === 'SCIENCE'
  );
}

interface ClipBookmark {
  id: string;
  channelId: string;
  channelTitle: string;
  programTitle: string;
  offsetSec: number;
  savedAtIso: string;
}

interface TvViewerConsoleProps {
  channels: BroadcastItem[];
  activeChannel: BroadcastItem;
  onSelectChannel: (channel: BroadcastItem) => void;
  onOpenEpgModal: () => void;
  onOpenM3uModal: () => void;
  onOpenUploadStudio: () => void;
  onOpenGovernanceModal: () => void;
}

const EDITORIAL_TABS = [
  { id: 'ALL', label: 'All Broadcasts' },
  { id: 'BENGALI', label: 'Bengali News & Diaspora' },
  { id: 'AMERICAS', label: 'American News' },
  { id: 'EUROPE', label: 'European & Global News' },
  { id: 'DISCOVERY_HISTORY', label: 'Discovery, History & Docs' },
  { id: 'SPORTS', label: 'Sports' },
  { id: 'KIDS', label: 'Cartoons & Kids' },
  { id: 'CLASSIC', label: 'Classic & Heritage' },
  { id: 'CITIZEN', label: 'Citizen Uploads' },
  { id: 'FAVORITES', label: 'Saved' },
];

export default function TvViewerConsole({
  channels,
  activeChannel,
  onSelectChannel,
  onOpenEpgModal,
  onOpenM3uModal,
  onOpenUploadStudio,
}: TvViewerConsoleProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const dvrRef = useRef<InMemoryTimeshiftDvr | null>(null);

  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [isAudioOnly, setIsAudioOnly] = useState<boolean>(false);
  const [isAmbientGlow, setIsAmbientGlow] = useState<boolean>(true);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [aspectRatio, setAspectRatio] = useState<'16:9' | '4:3'>('16:9');
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [isMultiViewOpen, setIsMultiViewOpen] = useState<boolean>(false);
  const [drawerLimit, setDrawerLimit] = useState<number>(80);
  const [showAllGrid, setShowAllGrid] = useState<boolean>(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Recent history & Previous Channel ("Back")
  const [previousChannelId, setPreviousChannelId] = useState<string | null>(null);
  const lastActiveIdRef = useRef<string>(activeChannel.id);
  const [recentChannelIds, setRecentChannelIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('bengaltv_recent_channels_v1');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // Direct Channel Number Dialing
  const [dialBuffer, setDialBuffer] = useState<string>('');
  const [isDialPadOpen, setIsDialPadOpen] = useState<boolean>(false);
  const dialTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sleep Timer (minutes countdown)
  const [sleepSecondsLeft, setSleepSecondsLeft] = useState<number | null>(null);
  const [isSleepMenuOpen, setIsSleepMenuOpen] = useState<boolean>(false);
  const [sleepExpiredNotice, setSleepExpiredNotice] = useState<boolean>(false);

  // Kids Safe Mode (4-Digit PIN Lock)
  const [kidsSafeMode, setKidsSafeMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('bengaltv_kids_mode_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [kidsPinModalMode, setKidsPinModalMode] = useState<'lock' | 'unlock' | null>(null);
  const [kidsPinInput, setKidsPinInput] = useState<string>('');
  const [kidsPinError, setKidsPinError] = useState<string>('');

  // Live Stream Health Checker
  const [streamHealth, setStreamHealth] = useState<Record<string, 'LIVE' | 'OFFLINE' | 'CHECKING'>>({});
  const [isCheckingHealth, setIsCheckingHealth] = useState<boolean>(false);
  const [hideOfflineChannels, setHideOfflineChannels] = useState<boolean>(false);

  // Instant Clip Bookmarking
  const [clipBookmarks, setClipBookmarks] = useState<ClipBookmark[]>(() => {
    try {
      const saved = localStorage.getItem('bengaltv_clip_bookmarks_v1');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [isBookmarksModalOpen, setIsBookmarksModalOpen] = useState<boolean>(false);
  const [bookmarkFeedback, setBookmarkFeedback] = useState<boolean>(false);
  const [copiedBookmarkId, setCopiedBookmarkId] = useState<string | null>(null);

  useEffect(() => {
    setDrawerLimit(80);
  }, [searchQuery, selectedCategory, isDrawerOpen]);

  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('bengaltv_saved_channels_v2');
      return saved
        ? JSON.parse(saved)
        : ['ch-bengal-tv-flagship', 'ch-abc-news-live-us', 'ch-somoy-tv', 'ch-dw-documentary'];
    } catch {
      return ['ch-bengal-tv-flagship', 'ch-abc-news-live-us'];
    }
  });

  const effectiveChannels = useMemo(
    () => (kidsSafeMode ? channels.filter(isKidsSafeChannel) : channels),
    [channels, kidsSafeMode]
  );

  // Track previous channel and Recent Watch History
  useEffect(() => {
    if (lastActiveIdRef.current !== activeChannel.id) {
      setPreviousChannelId(lastActiveIdRef.current);
      lastActiveIdRef.current = activeChannel.id;
    }
    setRecentChannelIds((prev) => {
      const next = [activeChannel.id, ...prev.filter((id) => id !== activeChannel.id)].slice(0, 8);
      try {
        localStorage.setItem('bengaltv_recent_channels_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, [activeChannel.id]);

  // Enforce Kids Safe channel selection if Kids Mode is active
  useEffect(() => {
    if (!kidsSafeMode || effectiveChannels.length === 0) return;
    if (!isKidsSafeChannel(activeChannel)) {
      const firstSafe =
        effectiveChannels.find((c) => c.id === 'ch-cartoon-network') || effectiveChannels[0];
      if (firstSafe) {
        onSelectChannel(firstSafe);
      }
    }
  }, [kidsSafeMode, effectiveChannels, activeChannel, onSelectChannel]);

  const timeshiftPolicy: TimeshiftPolicy = activeChannel.timeshiftPolicy || {
    allowed: true,
    maxBufferMinutes: 60,
    storagePolicy: 'IN_MEMORY_EPHEMERAL',
    rightsHolderAttribution: 'Bengal TV Broadcast Charter',
  };

  const [dvrState, setDvrState] = useState<TimeshiftBufferState>({
    isCapturing: true,
    isTimeshiftActive: false,
    bufferDurationSec: 0,
    bufferSizeBytes: 0,
    timeshiftOffsetSec: 0,
    maxBufferSec: (timeshiftPolicy.maxBufferMinutes || 60) * 60,
    isAllowed: timeshiftPolicy.allowed,
    rightsAttribution:
      timeshiftPolicy.rightsHolderAttribution || 'Bengal TV Broadcast Charter',
  });

  useEffect(() => {
    if (!dvrRef.current) {
      dvrRef.current = new InMemoryTimeshiftDvr(
        timeshiftPolicy.maxBufferMinutes || 60,
        timeshiftPolicy.allowed,
        timeshiftPolicy.rightsHolderAttribution
      );
    } else {
      dvrRef.current.clear();
      dvrRef.current.updatePolicy(
        timeshiftPolicy.maxBufferMinutes || 60,
        timeshiftPolicy.allowed,
        timeshiftPolicy.rightsHolderAttribution
      );
    }

    const unsubscribe = dvrRef.current.subscribe((state) => {
      setDvrState(state);
    });

    if (timeshiftPolicy.allowed) {
      dvrRef.current.startCapture();
    }

    return () => {
      unsubscribe();
      dvrRef.current?.stopCapture();
    };
  }, [
    activeChannel.id,
    timeshiftPolicy.allowed,
    timeshiftPolicy.maxBufferMinutes,
    timeshiftPolicy.rightsHolderAttribution,
  ]);

  useEffect(() => {
    return () => {
      if (dvrRef.current) {
        dvrRef.current.destroy();
        dvrRef.current = null;
      }
    };
  }, []);

  const formatOffset = (secs: number) => {
    if (secs <= 0) return '00:00';
    const mins = Math.floor(secs / 60);
    const remainingSecs = secs % 60;
    return `${mins.toString().padStart(2, '0')}:${remainingSecs.toString().padStart(2, '0')}`;
  };

  useEffect(() => {
    const handleFirstGesture = () => {
      setIsMuted(false);
      window.removeEventListener('click', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
      window.removeEventListener('touchstart', handleFirstGesture);
    };

    window.addEventListener('click', handleFirstGesture, { once: true });
    window.addEventListener('keydown', handleFirstGesture, { once: true });
    window.addEventListener('touchstart', handleFirstGesture, { once: true });

    return () => {
      window.removeEventListener('click', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
      window.removeEventListener('touchstart', handleFirstGesture);
    };
  }, []);

  const activeStripRef = useRef<HTMLButtonElement>(null);

  const handleRewind = (seconds: number) => {
    if (!dvrState.isAllowed) return;
    dvrRef.current?.rewind(seconds);
  };

  const handleForward = (seconds: number) => {
    if (!dvrState.isAllowed) return;
    dvrRef.current?.forward(seconds);
  };

  const handleJumpToLive = useCallback(() => {
    dvrRef.current?.jumpToLive();
    setIsPlaying(true);
  }, []);

  const handleTogglePlayPause = useCallback(() => {
    if (!dvrState.isAllowed) {
      setIsPlaying((prev) => !prev);
      return;
    }
    const isPausedNow = dvrRef.current?.togglePause();
    setIsPlaying(!isPausedNow);
  }, [dvrState.isAllowed]);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => !prev);
  }, []);

  const switchChannelByDelta = useCallback(
    (delta: number) => {
      const pool = effectiveChannels.length > 0 ? effectiveChannels : channels;
      const currentIndex = pool.findIndex((c) => c.id === activeChannel.id);
      if (currentIndex === -1) {
        if (pool[0]) onSelectChannel(pool[0]);
        return;
      }
      const nextIndex = (currentIndex + delta + pool.length) % pool.length;
      onSelectChannel(pool[nextIndex]);
    },
    [effectiveChannels, channels, activeChannel, onSelectChannel]
  );

  const handleLastChannelBack = useCallback(() => {
    if (!previousChannelId) return;
    const pool = effectiveChannels.length > 0 ? effectiveChannels : channels;
    const prevCh = pool.find((c) => c.id === previousChannelId);
    if (prevCh) {
      onSelectChannel(prevCh);
    }
  }, [previousChannelId, effectiveChannels, channels, onSelectChannel]);

  const tuneByChannelNumber = useCallback(
    (digits: string) => {
      const num = Number(digits);
      if (!digits || Number.isNaN(num)) return;
      const pool = effectiveChannels.length > 0 ? effectiveChannels : channels;
      const exact = pool.find((c) => c.channelNumber === num);
      if (exact) {
        onSelectChannel(exact);
      } else {
        const prefixMatch = pool.find((c) => String(c.channelNumber || '').startsWith(digits));
        if (prefixMatch) onSelectChannel(prefixMatch);
      }
    },
    [effectiveChannels, channels, onSelectChannel]
  );

  const pushDialDigit = useCallback(
    (digit: string) => {
      if (dialTimerRef.current) clearTimeout(dialTimerRef.current);
      setDialBuffer((prev) => {
        const next = `${prev}${digit}`.slice(-4);
        dialTimerRef.current = setTimeout(() => {
          tuneByChannelNumber(next);
          setDialBuffer('');
        }, 1150);
        return next;
      });
    },
    [tuneByChannelNumber]
  );

  useEffect(() => {
    return () => {
      if (dialTimerRef.current) clearTimeout(dialTimerRef.current);
    };
  }, []);

  // Sleep Timer countdown
  useEffect(() => {
    if (sleepSecondsLeft === null) return;
    if (sleepSecondsLeft <= 0) {
      setSleepSecondsLeft(null);
      setIsPlaying(false);
      setIsMuted(true);
      setSleepExpiredNotice(true);
      return;
    }
    const timer = setTimeout(() => {
      setSleepSecondsLeft((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [sleepSecondsLeft]);

  // Media Session API (Lock screen, Bluetooth headset & car display controls)
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: activeChannel.title,
        artist: activeChannel.currentProgramTitle || activeChannel.sourceNetwork,
        album: `${activeChannel.categoryLabel || 'Live Broadcast'} · CH ${activeChannel.channelNumber || '100'}`,
        artwork: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png' },
        ],
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', () => setIsPlaying(true));
      navigator.mediaSession.setActionHandler('pause', () => setIsPlaying(false));
      navigator.mediaSession.setActionHandler('previoustrack', () => switchChannelByDelta(-1));
      navigator.mediaSession.setActionHandler('nexttrack', () => switchChannelByDelta(1));
    } catch {
      // Ignore browsers that restrict specific MediaSession actions
    }
  }, [activeChannel, isPlaying, switchChannelByDelta]);

  const toggleFullscreen = () => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current
        .requestFullscreen()
        .then(() => setIsFullscreen(true))
        .catch(() => {});
    } else {
      document
        .exitFullscreen()
        .then(() => setIsFullscreen(false))
        .catch(() => {});
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }

      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        pushDialDigit(e.key);
        return;
      }

      if (e.key === 'Enter' && dialBuffer) {
        e.preventDefault();
        if (dialTimerRef.current) clearTimeout(dialTimerRef.current);
        tuneByChannelNumber(dialBuffer);
        setDialBuffer('');
        return;
      }

      switch (e.key) {
        case ' ':
          e.preventDefault();
          handleTogglePlayPause();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          handleRewind(e.shiftKey ? 30 : 10);
          break;
        case 'ArrowRight':
          e.preventDefault();
          handleForward(e.shiftKey ? 30 : 10);
          break;
        case 'b':
        case 'B':
          e.preventDefault();
          handleLastChannelBack();
          break;
        case 'l':
        case 'L':
          e.preventDefault();
          handleJumpToLive();
          break;
        case 'm':
        case 'M':
          handleToggleMute();
          break;
        case 'f':
        case 'F':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'ArrowUp':
          e.preventDefault();
          switchChannelByDelta(-1);
          break;
        case 'ArrowDown':
          e.preventDefault();
          switchChannelByDelta(1);
          break;
        case 'g':
        case 'G':
          e.preventDefault();
          onOpenEpgModal();
          break;
        case 'z':
        case 'Z':
          e.preventDefault();
          setIsDrawerOpen((prev) => !prev);
          break;
        case 'Escape':
          setIsDrawerOpen(false);
          setIsDialPadOpen(false);
          setIsSleepMenuOpen(false);
          setKidsPinModalMode(null);
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    switchChannelByDelta,
    onOpenEpgModal,
    handleTogglePlayPause,
    handleJumpToLive,
    handleToggleMute,
    handleLastChannelBack,
    pushDialDigit,
    tuneByChannelNumber,
    dialBuffer,
  ]);

  const toggleFavorite = (channelId: string) => {
    setFavorites((prev) => {
      const next = prev.includes(channelId)
        ? prev.filter((id) => id !== channelId)
        : [...prev, channelId];
      try {
        localStorage.setItem('bengaltv_saved_channels_v2', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const matchesEditorialTab = (c: BroadcastItem, tab: string): boolean => {
    if (tab === 'ALL') return true;
    if (tab === 'FAVORITES') return favorites.includes(c.id);

    const lang = (c.classificationTaxonomy?.language || '').toLowerCase();
    const country = (c.classificationTaxonomy?.country || c.location || '').toLowerCase();
    const region = (c.classificationTaxonomy?.region || '').toLowerCase();
    const titleLower = c.title.toLowerCase();

    if (tab === 'BENGALI') {
      return (
        lang.includes('bengali') ||
        region.includes('bengal') ||
        country.includes('bangladesh') ||
        country.includes('west bengal') ||
        /[\u0980-\u09FF]/.test(c.title) ||
        titleLower.includes('bangla') ||
        titleLower.includes('bengal') ||
        c.id === 'ch-bengal-tv-flagship'
      );
    }

    if (tab === 'AMERICAS') {
      return (
        country.includes('united states') ||
        country.includes('usa') ||
        region.includes('america') ||
        (c.location || '').toLowerCase().includes('new york') ||
        (c.location || '').toLowerCase().includes('washington')
      );
    }

    if (tab === 'EUROPE') {
      return (
        region.includes('europe') ||
        country.includes('united kingdom') ||
        country.includes('germany') ||
        country.includes('france') ||
        country.includes('europe') ||
        country.includes('qatar') ||
        country.includes('turkey') ||
        (c.location || '').toLowerCase().includes('london') ||
        (c.location || '').toLowerCase().includes('berlin') ||
        (c.location || '').toLowerCase().includes('paris')
      );
    }

    if (tab === 'DISCOVERY_HISTORY') {
      return (
        c.category === 'DOCUMENTARY' ||
        c.category === 'SCIENCE' ||
        c.category === 'EDUCATION' ||
        c.category === 'PUBLIC_SERVICE'
      );
    }

    if (tab === 'SPORTS') {
      return c.category === 'SPORTS';
    }

    if (tab === 'KIDS') {
      return c.category === 'CARTOONS' || c.category === 'CHILDREN';
    }

    if (tab === 'CLASSIC') {
      return c.category === 'CULTURE';
    }

    if (tab === 'CITIZEN') {
      return (
        c.id.startsWith('bc-') ||
        c.category === 'COMMUNITY' ||
        c.classificationTaxonomy?.editorialClass === 'COMMUNITY_DISPATCH'
      );
    }

    return true;
  };

  const handleConfirmKidsPin = async () => {
    const cleanPin = kidsPinInput.trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      setKidsPinError('Please enter a 4-digit numeric PIN.');
      return;
    }
    const hashed = await hashPin(cleanPin);

    if (kidsPinModalMode === 'lock') {
      try {
        localStorage.setItem('bengaltv_kids_pin_hash_v1', hashed);
        localStorage.setItem('bengaltv_kids_mode_v1', 'true');
      } catch {}
      setKidsSafeMode(true);
      setSelectedCategory('ALL');
      setKidsPinModalMode(null);
      setKidsPinInput('');
      setKidsPinError('');
      return;
    }

    if (kidsPinModalMode === 'unlock') {
      let storedHash = '';
      try {
        storedHash = localStorage.getItem('bengaltv_kids_pin_hash_v1') || '';
      } catch {}
      if (!storedHash || storedHash === hashed) {
        try {
          localStorage.setItem('bengaltv_kids_mode_v1', 'false');
        } catch {}
        setKidsSafeMode(false);
        setKidsPinModalMode(null);
        setKidsPinInput('');
        setKidsPinError('');
      } else {
        setKidsPinError('Incorrect PIN. Please try again.');
      }
    }
  };

  const filteredChannels = effectiveChannels.filter((c) => {
    const matchesCat = matchesEditorialTab(c, selectedCategory);
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      c.title.toLowerCase().includes(q) ||
      (c.location && c.location.toLowerCase().includes(q)) ||
      (c.categoryLabel && c.categoryLabel.toLowerCase().includes(q)) ||
      String(c.channelNumber || '').includes(q);
    const matchesHealth = !hideOfflineChannels || streamHealth[c.id] !== 'OFFLINE';
    return matchesCat && matchesSearch && matchesHealth;
  });

  const handleCheckStreamHealth = useCallback(async () => {
    if (isCheckingHealth) return;
    setIsCheckingHealth(true);

    const targets = filteredChannels.slice(0, 48);
    const urlToChannelIds = new Map<string, string[]>();
    const immediateUpdates: Record<string, 'LIVE' | 'OFFLINE' | 'CHECKING'> = {};

    for (const ch of targets) {
      if (ch.streamType === 'youtube' || ch.youtubeId || ch.youtubeChannelId) {
        immediateUpdates[ch.id] = 'LIVE';
        continue;
      }
      const probeUrl = ch.hlsUrl || ch.videoUrl;
      if (probeUrl && probeUrl.startsWith('https://')) {
        immediateUpdates[ch.id] = 'CHECKING';
        const existing = urlToChannelIds.get(probeUrl) || [];
        existing.push(ch.id);
        urlToChannelIds.set(probeUrl, existing);
      } else {
        immediateUpdates[ch.id] = 'OFFLINE';
      }
    }

    setStreamHealth((prev) => ({ ...prev, ...immediateUpdates }));

    const allUrls = Array.from(urlToChannelIds.keys()).slice(0, 48);
    if (allUrls.length === 0) {
      setIsCheckingHealth(false);
      return;
    }

    const batches: string[][] = [];
    for (let i = 0; i < allUrls.length; i += 24) {
      batches.push(allUrls.slice(i, i + 24));
    }

    try {
      for (const batch of batches) {
        const resp = await fetch('/api/stream-health', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ urls: batch }),
        });
        if (resp.ok) {
          const data = (await resp.json()) as { results?: Record<string, 'LIVE' | 'OFFLINE'> };
          const results = data.results || {};
          const nextUpdates: Record<string, 'LIVE' | 'OFFLINE'> = {};
          for (const probeUrl of batch) {
            const ids = urlToChannelIds.get(probeUrl) || [];
            const status = results[probeUrl] || 'OFFLINE';
            for (const id of ids) {
              nextUpdates[id] = status;
            }
          }
          setStreamHealth((prev) => ({ ...prev, ...nextUpdates }));
        } else {
          const offlineUpdates: Record<string, 'OFFLINE'> = {};
          for (const probeUrl of batch) {
            for (const id of urlToChannelIds.get(probeUrl) || []) {
              offlineUpdates[id] = 'OFFLINE';
            }
          }
          setStreamHealth((prev) => ({ ...prev, ...offlineUpdates }));
        }
      }
    } catch {
      const fallbackUpdates: Record<string, 'OFFLINE'> = {};
      for (const ids of urlToChannelIds.values()) {
        for (const id of ids) fallbackUpdates[id] = 'OFFLINE';
      }
      setStreamHealth((prev) => ({ ...prev, ...fallbackUpdates }));
    } finally {
      setIsCheckingHealth(false);
    }
  }, [filteredChannels, isCheckingHealth]);

  const handleSaveBookmark = useCallback(() => {
    const entry: ClipBookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      channelId: activeChannel.id,
      channelTitle: activeChannel.title,
      programTitle: activeChannel.currentProgramTitle || 'Live Broadcast Moment',
      offsetSec: dvrState.timeshiftOffsetSec,
      savedAtIso: new Date().toISOString(),
    };
    setClipBookmarks((prev) => {
      const next = [entry, ...prev].slice(0, 40);
      try {
        localStorage.setItem('bengaltv_clip_bookmarks_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
    setBookmarkFeedback(true);
    setTimeout(() => setBookmarkFeedback(false), 1800);
  }, [activeChannel, dvrState.timeshiftOffsetSec]);

  const handleDeleteBookmark = useCallback((bookmarkId: string) => {
    setClipBookmarks((prev) => {
      const next = prev.filter((b) => b.id !== bookmarkId);
      try {
        localStorage.setItem('bengaltv_clip_bookmarks_v1', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const recentChannels = useMemo(
    () =>
      recentChannelIds
        .map((id) => effectiveChannels.find((c) => c.id === id))
        .filter((c): c is BroadcastItem => Boolean(c)),
    [recentChannelIds, effectiveChannels]
  );

  return (
    <div
      ref={containerRef}
      className={`relative w-full bg-[#000000] text-[#F5F5F7] flex flex-col select-none overflow-x-hidden ${
        isFullscreen ? 'h-screen w-screen' : 'min-h-[calc(100vh-64px)]'
      }`}
    >
      {/* 1. Broadcast Video Stage - Pure Cinematic Black + Optional Ambient Glow */}
      <div className="relative w-full bg-[#000000] sm:px-6 sm:pt-3 sm:pb-1 flex justify-center overflow-hidden">
        {isAmbientGlow && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-full flex justify-center"
          >
            <div className="w-[82%] max-w-[1200px] h-full bg-[radial-gradient(ellipse_at_center,rgba(0,102,204,0.22)_0%,rgba(56,152,255,0.08)_45%,transparent_75%)] blur-2xl" />
          </div>
        )}

        <div
          className={`relative w-full ${
            aspectRatio === '16:9'
              ? 'aspect-video max-w-[1440px]'
              : 'aspect-[4/3] max-w-[1040px]'
          } max-h-[70vh] bg-[#000000] sm:rounded-2xl sm:ring-1 sm:ring-white/10 shadow-[0_12px_40px_rgba(0,0,0,0.8)] flex items-center justify-center overflow-hidden transition-all duration-200`}
        >
          <UniversalVideoPlayer
            channel={activeChannel}
            isMuted={isMuted}
            isPlaying={isPlaying}
            isAudioOnly={isAudioOnly}
            timeshiftOffset={dvrState.timeshiftOffsetSec}
            maxBufferSeconds={dvrState.maxBufferSec}
            isTimeshiftAllowed={dvrState.isAllowed}
            onTogglePlayPause={handleTogglePlayPause}
            onToggleMute={handleToggleMute}
            onToggleAudioOnly={() => setIsAudioOnly((prev) => !prev)}
            onRewind={handleRewind}
            onForward={handleForward}
            onJumpToLive={handleJumpToLive}
            onSwitchChannel={switchChannelByDelta}
            onFullscreenToggle={toggleFullscreen}
            isFullscreen={isFullscreen}
          />

          {/* Numeric Channel Dial OSD Overlay */}
          {dialBuffer && (
            <div className="absolute top-14 right-4 z-40 px-4 py-2 rounded-2xl bg-black/80 backdrop-blur-md border border-[#3390EC]/50 shadow-2xl pointer-events-none">
              <div className="text-[10px] uppercase tracking-wider text-[#8E8E93] font-semibold">
                Tuning Channel
              </div>
              <div className="text-xl font-mono font-bold text-[#3898FF] tabular-nums">
                CH {dialBuffer}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Sleep Timer Expired Notice */}
      {sleepExpiredNotice && (
        <div className="bg-[#12121A] border-b border-[#3390EC]/30 px-4 py-2 text-xs text-white flex items-center justify-center gap-3">
          <Moon size={14} className="text-[#3898FF]" />
          <span>Sleep timer finished — playback has been paused.</span>
          <button
            type="button"
            onClick={() => {
              setSleepExpiredNotice(false);
              setIsPlaying(true);
              setIsMuted(false);
            }}
            className="px-3 py-1 rounded-full bg-[#0066CC] hover:bg-[#0A84FF] text-[11px] font-semibold cursor-pointer"
          >
            Resume
          </button>
          <button
            type="button"
            onClick={() => setSleepExpiredNotice(false)}
            className="text-[#8E8E93] hover:text-white cursor-pointer"
            aria-label="Dismiss sleep notice"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* 2. Live Breaking News Wire */}
      <BreakingNewsTicker />

      {/* 3. Studio Transport & In-Memory DVR Bar */}
      <div className="bg-[#0E0E12] border-b border-[#1F1F24] px-4 sm:px-8 py-3 flex flex-col gap-2.5">
        <div className="max-w-7xl w-full mx-auto flex flex-col gap-2.5">
          {/* Status Row */}
          <div className="flex items-center justify-between text-xs gap-3">
            <div className="flex items-center gap-2 text-[#98989F] truncate">
              {dvrState.timeshiftOffsetSec === 0 ? (
                <span className="inline-flex items-center gap-1.5 text-[#FF453A] font-bold shrink-0">
                  <span className="w-2 h-2 rounded-full bg-[#FF453A] animate-live-pulse" />
                  <span>LIVE</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[#3390EC] font-semibold font-mono tabular-nums shrink-0">
                  <History size={13} />
                  <span>DVR -{formatOffset(dvrState.timeshiftOffsetSec)}</span>
                </span>
              )}
              <span className="text-[#38383E]">·</span>
              <span className="font-bold text-white truncate text-xs sm:text-sm">
                {activeChannel.title}
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0 text-xs">
              <span className="hidden md:inline font-mono tabular-nums text-[#8E8E93]">
                CH {activeChannel.channelNumber || '100'} · {activeChannel.location}
              </span>

              {dvrState.timeshiftOffsetSec > 0 && (
                <button
                  type="button"
                  onClick={handleJumpToLive}
                  className="px-3 py-1 bg-[#D70015] hover:bg-[#FF453A] text-white font-semibold rounded-full text-[11px] flex items-center gap-1 shrink-0 cursor-pointer whitespace-nowrap transition-colors shadow-xs"
                >
                  <Radio size={11} />
                  <span>Return to Live</span>
                </button>
              )}
            </div>
          </div>

          {/* Timeshift Scrubber */}
          {dvrState.isAllowed ? (
            <div className="flex flex-col gap-1">
              <input
                type="range"
                min="0"
                max={Math.max(10, dvrState.bufferDurationSec)}
                step="1"
                value={Math.max(0, dvrState.bufferDurationSec - dvrState.timeshiftOffsetSec)}
                onChange={(e) => {
                  const targetProgress = Number(e.target.value);
                  const newOffset = Math.max(0, dvrState.bufferDurationSec - targetProgress);
                  dvrRef.current?.seekOffset(newOffset);
                }}
                className="w-full h-1.5 bg-[#24242A] rounded-lg appearance-none cursor-pointer accent-[#0066CC]"
                title="Scrub live broadcast buffer"
              />
              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-[#8E8E93]">
                <span>-{formatOffset(dvrState.bufferDurationSec)} buffer</span>
                <span className="text-[#AEAEB2] font-medium">
                  {dvrState.timeshiftOffsetSec === 0
                    ? 'Synchronized with live broadcast'
                    : `Timeshift offset -${formatOffset(dvrState.timeshiftOffsetSec)}`}
                </span>
                <span className="text-[#3390EC]">LIVE</span>
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-[#8E8E93] flex items-center gap-1.5">
              <Lock size={12} />
              <span>Timeshift buffer disabled by broadcaster policy.</span>
            </div>
          )}

          {/* Clean Rounded Broadcast Transport Strip */}
          <div className="flex items-center justify-between gap-2 pt-0.5 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => switchChannelByDelta(-1)}
                className="py-2 px-3.5 bg-[#19191F] hover:bg-[#25252D] border border-white/10 rounded-full text-xs font-semibold text-white flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
                title="Previous Channel"
              >
                <ChevronUp size={15} />
                <span>CH -</span>
              </button>

              <button
                type="button"
                onClick={() => switchChannelByDelta(1)}
                className="py-2 px-3.5 bg-[#19191F] hover:bg-[#25252D] border border-white/10 rounded-full text-xs font-semibold text-white flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
                title="Next Channel"
              >
                <span>CH +</span>
                <ChevronDown size={15} />
              </button>

              <button
                type="button"
                onClick={handleLastChannelBack}
                disabled={!previousChannelId}
                className="py-2 px-3 bg-[#19191F] hover:bg-[#25252D] disabled:opacity-40 border border-white/10 rounded-full text-xs font-semibold text-white flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
                title="Last Channel (Shortcut: B)"
              >
                <Undo2 size={14} className="text-[#3390EC]" />
                <span className="hidden md:inline">Back</span>
              </button>

              <button
                type="button"
                onClick={() => setIsDialPadOpen(true)}
                className="py-2 px-3 bg-[#19191F] hover:bg-[#25252D] border border-white/10 rounded-full text-xs font-semibold text-white flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
                title="Dial Channel Number"
              >
                <Hash size={14} className="text-[#AEAEB2]" />
                <span className="hidden md:inline">Dial</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleRewind(10)}
                disabled={!dvrState.isAllowed}
                className="py-2 px-3.5 bg-[#19191F] hover:bg-[#25252D] disabled:opacity-40 border border-white/10 rounded-full text-xs font-mono tabular-nums font-medium text-white flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
              >
                <RotateCcw size={14} />
                <span>-10s</span>
              </button>

              <button
                type="button"
                onClick={handleTogglePlayPause}
                className="py-2 px-6 bg-[#0066CC] hover:bg-[#0A84FF] text-white font-semibold rounded-full flex items-center justify-center cursor-pointer transition-all shadow-[0_4px_14px_rgba(0,102,204,0.35)]"
                title="Play / Pause"
              >
                {isPlaying ? <Pause size={16} /> : <Play size={16} className="fill-white" />}
              </button>

              <button
                type="button"
                onClick={() => handleForward(10)}
                disabled={!dvrState.isAllowed || dvrState.timeshiftOffsetSec === 0}
                className="py-2 px-3.5 bg-[#19191F] hover:bg-[#25252D] disabled:opacity-40 border border-white/10 rounded-full text-xs font-mono tabular-nums font-medium text-white flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
              >
                <RotateCw size={14} />
                <span>+10s</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIsMultiViewOpen(true)}
                className="py-2 px-3 bg-[#19191F] hover:bg-[#25252D] border border-white/10 rounded-full text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
                title="Open 2×2 Multi-View Newsroom Grid"
              >
                <LayoutGrid size={14} className="text-[#3390EC]" />
                <span className="hidden xl:inline">Multi-View</span>
              </button>

              <button
                type="button"
                onClick={() => setIsAudioOnly((prev) => !prev)}
                className={`py-2 px-3 border rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-2xs transition-colors ${
                  isAudioOnly
                    ? 'bg-[#30D158]/20 border-[#30D158]/50 text-[#30D158]'
                    : 'bg-[#19191F] hover:bg-[#25252D] border-white/10 text-white'
                }`}
                title="Audio-Only Radio Mode"
              >
                <Headphones size={14} />
                <span className="hidden xl:inline">Radio</span>
              </button>

              <button
                type="button"
                onClick={() => setIsSleepMenuOpen((prev) => !prev)}
                className={`py-2 px-3 border rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-2xs transition-colors ${
                  sleepSecondsLeft !== null
                    ? 'bg-[#0066CC]/25 border-[#3390EC]/60 text-[#3898FF]'
                    : 'bg-[#19191F] hover:bg-[#25252D] border-white/10 text-white'
                }`}
                title="Sleep Timer"
              >
                <Moon size={14} />
                <span className="font-mono tabular-nums text-[11px]">
                  {sleepSecondsLeft !== null ? formatOffset(sleepSecondsLeft) : 'Sleep'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setKidsPinError('');
                  setKidsPinInput('');
                  setKidsPinModalMode(kidsSafeMode ? 'unlock' : 'lock');
                }}
                className={`py-2 px-3 border rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-2xs transition-colors ${
                  kidsSafeMode
                    ? 'bg-[#30D158] border-[#30D158] text-black'
                    : 'bg-[#19191F] hover:bg-[#25252D] border-white/10 text-white'
                }`}
                title={kidsSafeMode ? 'Kids Safe Mode Active (Click to Unlock)' : 'Enable Kids Safe PIN Lock'}
              >
                {kidsSafeMode ? <Lock size={14} /> : <Unlock size={14} className="text-[#8E8E93]" />}
                <span className="hidden lg:inline">{kidsSafeMode ? 'Kids Locked' : 'Kids PIN'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsAmbientGlow((prev) => !prev)}
                className={`p-2 border rounded-full flex items-center justify-center cursor-pointer shadow-2xs transition-colors ${
                  isAmbientGlow
                    ? 'bg-[#101C33] border-[#3390EC]/50 text-[#3898FF]'
                    : 'bg-[#19191F] hover:bg-[#25252D] border-white/10 text-[#8E8E93]'
                }`}
                title="Toggle Cinema Ambient Glow"
              >
                <Sparkles size={14} />
              </button>

              {/* Aspect Ratio Toggle (16:9 / 4:3) */}
              <button
                type="button"
                onClick={() => setAspectRatio((prev) => (prev === '16:9' ? '4:3' : '16:9'))}
                className="py-2 px-3 bg-[#19191F] hover:bg-[#25252D] border border-white/10 rounded-full text-xs font-mono tabular-nums font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
                title="Toggle Aspect Ratio (16:9 / 4:3)"
              >
                <Monitor size={14} className="text-[#3390EC]" />
                <span>{aspectRatio}</span>
              </button>

              <button
                type="button"
                onClick={handleToggleMute}
                className="p-2.5 bg-[#19191F] hover:bg-[#25252D] border border-white/10 rounded-full text-white flex items-center justify-center cursor-pointer shadow-2xs transition-colors"
                title={isMuted ? 'Unmute' : 'Mute'}
              >
                {isMuted ? (
                  <VolumeX size={16} className="text-[#FF453A]" />
                ) : (
                  <Volume2 size={16} className="text-[#30D158]" />
                )}
              </button>

              <button
                type="button"
                onClick={handleSaveBookmark}
                className={`py-2 px-3 border rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-2xs transition-colors ${
                  bookmarkFeedback
                    ? 'bg-[#30D158]/20 border-[#30D158]/50 text-[#30D158]'
                    : 'bg-[#19191F] hover:bg-[#25252D] border-white/10 text-white'
                }`}
                title="Bookmark This Broadcast Moment"
              >
                {bookmarkFeedback ? <BookmarkCheck size={14} /> : <Bookmark size={14} className="text-[#3898FF]" />}
                <span className="hidden xl:inline">{bookmarkFeedback ? 'Saved' : 'Bookmark'}</span>
              </button>

              {clipBookmarks.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsBookmarksModalOpen(true)}
                  className="py-2 px-3 bg-[#19191F] hover:bg-[#25252D] border border-white/10 rounded-full text-xs font-semibold text-white flex items-center gap-1 cursor-pointer whitespace-nowrap shadow-2xs transition-colors"
                  title="View Saved Broadcast Moments"
                >
                  <span className="font-mono text-[#3898FF]">{clipBookmarks.length}</span>
                  <span className="hidden xl:inline">Moments</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setIsDrawerOpen(!isDrawerOpen)}
                className={`py-2 px-4 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-2xs transition-colors ${
                  isDrawerOpen
                    ? 'bg-[#0066CC] text-white'
                    : 'bg-[#19191F] hover:bg-[#25252D] border border-white/10 text-white'
                }`}
                title="Open Full Channel Directory"
              >
                <ListFilter size={15} />
                <span className="hidden sm:inline">All Channels</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* 4. Editorial Directory & Regional Filter Workspace */}
      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-8 py-6 space-y-6">
        {/* Kids Mode Active Notice */}
        {kidsSafeMode && (
          <div className="rounded-2xl bg-[#0D2114] border border-[#30D158]/35 px-4 py-3 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-[#30D158] font-semibold">
              <ShieldAlert size={15} />
              <span>
                Kids Safe Mode is active — only Cartoons, Kids, Education, and Science channels are visible.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setKidsPinError('');
                setKidsPinInput('');
                setKidsPinModalMode('unlock');
              }}
              className="px-3 py-1 rounded-full bg-[#30D158] text-black font-semibold text-[11px] cursor-pointer shrink-0"
            >
              Unlock with PIN
            </button>
          </div>
        )}

        {/* Recent Watch History Quick Strip */}
        {recentChannels.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8E8E93] shrink-0 flex items-center gap-1">
              <History size={12} />
              <span>Recent</span>
            </span>
            {recentChannels.map((rc) => {
              const isCurr = rc.id === activeChannel.id;
              return (
                <button
                  key={`recent-${rc.id}`}
                  type="button"
                  onClick={() => onSelectChannel(rc)}
                  className={`p-1 pr-3 rounded-full border flex items-center gap-2 shrink-0 cursor-pointer transition-colors ${
                    isCurr
                      ? 'bg-[#101C33] border-[#3390EC]/80 text-[#54A8FF]'
                      : 'bg-[#121217] border-white/10 hover:bg-[#1C1C23] text-white/90'
                  }`}
                >
                  <ChannelLogoAvatar channel={rc} size="sm" />
                  <span className="text-[11px] font-semibold whitespace-nowrap">{rc.title}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Segmented Regional & Editorial Filter Bar + Search */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar bg-[#121217] border border-white/10 p-1 rounded-full">
            {(kidsSafeMode
              ? EDITORIAL_TABS.filter((t) => ['ALL', 'KIDS', 'FAVORITES'].includes(t.id))
              : EDITORIAL_TABS
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSelectedCategory(tab.id)}
                className={`px-3.5 py-1.5 rounded-full whitespace-nowrap text-xs font-semibold transition-all cursor-pointer shrink-0 ${
                  selectedCategory === tab.id
                    ? 'bg-[#252530] text-white shadow-xs'
                    : 'text-[#8E8E93] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-72 shrink-0">
            <Search
              size={14}
              className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6E6E73]"
            />
            <input
              type="text"
              placeholder="Search Al Jazeera, Discovery, History, Sports, Classics..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-[#121217] border border-white/10 rounded-full pl-9 pr-4 py-2 text-xs text-white placeholder-[#6E6E73] focus:outline-none focus:border-[#0066CC] shadow-2xs transition-colors"
            />
          </div>
        </div>

        {/* Channel Grid / Horizontal Strip */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#8E8E93]">
            <div className="font-semibold text-white">
              Verified Broadcast Lineup ·{' '}
              <span className="font-mono tabular-nums text-[#8E8E93]">
                {filteredChannels.length} channels
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleCheckStreamHealth}
                disabled={isCheckingHealth}
                className="px-3 py-1 rounded-full bg-[#15151C] hover:bg-[#1E1E28] border border-white/10 text-[#3898FF] font-semibold cursor-pointer whitespace-nowrap flex items-center gap-1.5 disabled:opacity-60 transition-colors"
                title="Test live feed availability across visible channels"
              >
                <Signal size={12} className={isCheckingHealth ? 'animate-pulse' : ''} />
                <span>{isCheckingHealth ? 'Checking Signals...' : 'Check Signals'}</span>
              </button>

              {Object.keys(streamHealth).length > 0 && (
                <button
                  type="button"
                  onClick={() => setHideOfflineChannels((prev) => !prev)}
                  className={`px-3 py-1 rounded-full border font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                    hideOfflineChannels
                      ? 'bg-[#30D158]/20 border-[#30D158]/50 text-[#30D158]'
                      : 'bg-[#15151C] border-white/10 text-[#AEAEB2] hover:text-white'
                  }`}
                >
                  {hideOfflineChannels ? 'Showing Live Only' : 'Hide Offline'}
                </button>
              )}

              <span className="text-[#333338] hidden sm:inline">·</span>
              <button
                type="button"
                onClick={onOpenM3uModal}
                className="text-[#3390EC] hover:underline font-semibold cursor-pointer whitespace-nowrap"
              >
                + Load M3U Regional Packs
              </button>
              <span className="text-[#333338]">·</span>
              <button
                type="button"
                onClick={() => setIsDrawerOpen(true)}
                className="text-[#AEAEB2] hover:text-white font-semibold cursor-pointer whitespace-nowrap transition-colors"
              >
                Directory View →
              </button>
            </div>
          </div>

          {filteredChannels.length === 0 ? (
            <div className="bg-[#121216] border border-[#222228] rounded-2xl p-8 text-center text-xs text-[#8E8E93] shadow-2xs">
              No channels match your current filter. Select another desk or load additional streams from the M3U Directory.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
                {(showAllGrid ? filteredChannels : filteredChannels.slice(0, 36)).map((c) => {
                  const isActive = c.id === activeChannel.id;
                  const health = streamHealth[c.id];
                  return (
                    <button
                      key={c.id}
                      type="button"
                      ref={isActive ? activeStripRef : undefined}
                      onClick={() => onSelectChannel(c)}
                      className={`p-1.5 pr-3 rounded-full border flex items-center justify-between gap-2 min-w-0 text-left cursor-pointer transition-all ${
                        isActive
                          ? 'bg-[#101C33] border-[#3390EC]/80 ring-1 ring-[#3390EC]/35 shadow-[0_4px_14px_rgba(0,102,204,0.25)]'
                          : 'bg-[#141419] border-white/10 hover:bg-[#1C1C23] hover:border-white/20 shadow-2xs'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <ChannelLogoAvatar channel={c} size="sm" />
                        <span
                          className={`text-xs font-semibold truncate ${
                            isActive ? 'text-[#54A8FF]' : 'text-white/95'
                          }`}
                        >
                          {c.title}
                        </span>
                      </div>
                      {health && (
                        <span
                          title={
                            health === 'LIVE'
                              ? 'Signal Verified Live'
                              : health === 'CHECKING'
                              ? 'Checking Signal...'
                              : 'Feed Offline / Unreachable'
                          }
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            health === 'LIVE'
                              ? 'bg-[#30D158]'
                              : health === 'CHECKING'
                              ? 'bg-[#FF9F0A] animate-pulse'
                              : 'bg-[#FF453A]'
                          }`}
                        />
                      )}
                    </button>
                  );
                })}
              </div>

              {filteredChannels.length > 36 && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setShowAllGrid((prev) => !prev)}
                    className="px-4 py-1.5 bg-[#141419] hover:bg-[#1C1C23] border border-white/10 rounded-full text-xs font-semibold text-[#AEAEB2] hover:text-white transition-colors cursor-pointer"
                  >
                    {showAllGrid
                      ? 'Show Top 36 Channels'
                      : `Show All ${filteredChannels.length} Channels`}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Active Channel Dossier & Contributor Studio Banner */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 bg-[#121217] border border-white/10 rounded-3xl p-5 sm:p-6 shadow-xs flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <ChannelLogoAvatar channel={activeChannel} size="md" />
                  <h2 className="text-base font-bold text-white truncate">
                    {activeChannel.title}
                  </h2>
                </div>

                <button
                  type="button"
                  onClick={() => toggleFavorite(activeChannel.id)}
                  className="p-2 text-[#8E8E93] hover:text-[#3390EC] rounded-full hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                  title="Save Channel"
                >
                  <Star
                    size={16}
                    className={
                      favorites.includes(activeChannel.id)
                        ? 'fill-[#3390EC] text-[#3390EC]'
                        : ''
                    }
                  />
                </button>
              </div>

              <div className="text-xs text-[#8E8E93]">
                {activeChannel.location} · {activeChannel.categoryLabel} ·{' '}
                <span className="text-[#30D158] font-medium">
                  Editorial & Stream Mapping Verified
                </span>
              </div>

              <p className="text-xs text-[#AEAEB2] leading-relaxed">
                {activeChannel.description}
              </p>
            </div>

            <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-[#8E8E93]">
                {activeChannel.currentProgramTitle ? (
                  <>
                    Now On Air:{' '}
                    <strong className="text-white">
                      {activeChannel.currentProgramTitle}
                    </strong>
                  </>
                ) : (
                  '24/7 Continuous Journalistic & Documentary Feed'
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onOpenEpgModal}
                  className="px-4 py-2 bg-[#1C1C22] hover:bg-[#282830] border border-white/10 rounded-full text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shadow-2xs"
                >
                  <Layers size={14} />
                  <span>Program Guide</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenM3uModal}
                  className="px-4 py-2 bg-[#1C1C22] hover:bg-[#282830] border border-white/10 rounded-full text-xs font-semibold text-white flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shadow-2xs"
                >
                  <Globe size={14} />
                  <span>M3U Directory</span>
                </button>
              </div>
            </div>
          </div>

          {/* Citizen Journalism & Documentary Upload Callout */}
          <div className="lg:col-span-4 bg-[#121217] border border-white/10 rounded-3xl p-5 sm:p-6 shadow-xs flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#30D158]">
                <ShieldCheck size={15} />
                <span>Verified Global & Community Broadcasts</span>
              </div>
              <h3 className="text-base font-bold text-white">
                Broadcast Your Field Report or Documentary
              </h3>
              <p className="text-xs text-[#AEAEB2] leading-relaxed">
                Registered contributors worldwide can upload journalistic news and humanitarian documentaries. Approved videos are published immediately for community or global viewing.
              </p>
            </div>

            <button
              type="button"
              onClick={onOpenUploadStudio}
              className="w-full py-2.5 px-5 bg-[#0066CC] hover:bg-[#0A84FF] text-white font-semibold text-xs rounded-full flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap shadow-[0_4px_14px_rgba(0,102,204,0.3)]"
            >
              <Upload size={14} />
              <span>Open Upload & Contributor Studio</span>
            </button>
          </div>
        </div>
      </div>

      {/* 5. Slide-Over Full Channel Directory Drawer */}
      {isDrawerOpen && (
        <aside
          aria-label="Channel Directory Drawer"
          className="fixed inset-y-0 right-0 w-full sm:w-96 bg-[#101014]/98 backdrop-blur-2xl border-l border-[#222228] z-50 flex flex-col shadow-2xl"
        >
          <div className="p-4 border-b border-[#222228] flex items-center justify-between">
            <div>
              <h2 className="font-bold text-sm text-white">
                Channel Directory ({filteredChannels.length})
              </h2>
              <span className="text-[11px] text-[#8E8E93]">
                News · Discovery · History · Sports · Kids · Classics
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsDrawerOpen(false);
                  onOpenM3uModal();
                }}
                className="px-3 py-1.5 bg-[#1C1C22] hover:bg-[#282830] text-[#3390EC] border border-white/10 rounded-full text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                + M3U
              </button>
              <button
                type="button"
                onClick={() => setIsDrawerOpen(false)}
                className="w-8 h-8 flex items-center justify-center text-[#8E8E93] hover:text-white rounded-full bg-[#1C1C22] hover:bg-[#282830] border border-white/10 cursor-pointer"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="p-3 border-b border-[#222228]">
            <div className="relative">
              <Search
                size={14}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6E6E73]"
              />
              <input
                type="text"
                placeholder="Filter by channel name, country, or number..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[#18181E] border border-white/10 rounded-full pl-9 pr-4 py-2 text-xs text-white placeholder-[#6E6E73] focus:outline-none focus:border-[#0066CC] focus:bg-[#1E1E26]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {filteredChannels.slice(0, drawerLimit).map((c) => {
              const isActive = c.id === activeChannel.id;
              return (
                <div
                  key={c.id}
                  onClick={() => {
                    onSelectChannel(c);
                    setIsDrawerOpen(false);
                  }}
                  className={`p-1.5 pr-3 rounded-full flex items-center justify-between cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-[#0066CC] text-white font-semibold'
                      : 'hover:bg-[#1A1A20] text-[#E5E5EA]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ChannelLogoAvatar channel={c} size="sm" />
                    <span className="text-xs font-semibold truncate">{c.title}</span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {streamHealth[c.id] && (
                      <span
                        className={`w-2 h-2 rounded-full ${
                          streamHealth[c.id] === 'LIVE'
                            ? 'bg-[#30D158]'
                            : streamHealth[c.id] === 'CHECKING'
                            ? 'bg-[#FF9F0A] animate-pulse'
                            : 'bg-[#FF453A]'
                        }`}
                        title={streamHealth[c.id]}
                      />
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFavorite(c.id);
                      }}
                      className="p-1.5 rounded-full cursor-pointer shrink-0"
                    >
                      <Star
                        size={14}
                        className={
                          favorites.includes(c.id)
                            ? isActive
                              ? 'fill-white text-white'
                              : 'fill-[#3390EC] text-[#3390EC]'
                            : 'opacity-40 text-[#6E6E73]'
                        }
                      />
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredChannels.length > drawerLimit && (
              <div className="p-2 pt-3 pb-6">
                <button
                  type="button"
                  onClick={() => setDrawerLimit((prev) => prev + 100)}
                  className="w-full py-2.5 bg-[#18181E] hover:bg-[#222228] text-white font-semibold text-xs rounded-full border border-white/10 cursor-pointer"
                >
                  Show 100 more ({filteredChannels.length - drawerLimit} remaining)
                </button>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* 6. Numeric Remote Channel Dialer Modal */}
      {isDialPadOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsDialPadOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-[#14141A] border border-white/15 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Channel Remote Dial</h3>
              <button
                type="button"
                onClick={() => setIsDialPadOpen(false)}
                className="p-1.5 rounded-full hover:bg-white/10 text-[#8E8E93] hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="rounded-2xl bg-[#0A0A0C] border border-white/10 px-4 py-3 text-center font-mono text-2xl font-bold text-[#3898FF] tracking-widest">
              {dialBuffer ? `CH ${dialBuffer}` : `CH ${activeChannel.channelNumber || '100'}`}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', 'Go'].map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    if (key === 'Clear') {
                      if (dialTimerRef.current) clearTimeout(dialTimerRef.current);
                      setDialBuffer('');
                    } else if (key === 'Go') {
                      if (dialTimerRef.current) clearTimeout(dialTimerRef.current);
                      tuneByChannelNumber(dialBuffer);
                      setDialBuffer('');
                      setIsDialPadOpen(false);
                    } else {
                      pushDialDigit(key);
                    }
                  }}
                  className={`py-3 rounded-2xl text-sm font-bold transition-colors cursor-pointer ${
                    key === 'Go'
                      ? 'bg-[#0066CC] hover:bg-[#0A84FF] text-white'
                      : key === 'Clear'
                      ? 'bg-[#24242C] hover:bg-[#32323D] text-[#AEAEB2] text-xs'
                      : 'bg-[#1B1B22] hover:bg-[#282833] text-white font-mono'
                  }`}
                >
                  {key}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 7. Sleep Timer Picker Modal */}
      {isSleepMenuOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsSleepMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-[#14141A] border border-white/15 p-5 shadow-2xl space-y-3"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Moon size={16} className="text-[#3898FF]" />
                <h3 className="text-sm font-bold text-white">Sleep Timer</h3>
              </div>
              <button
                type="button"
                onClick={() => setIsSleepMenuOpen(false)}
                className="p-1.5 rounded-full hover:bg-white/10 text-[#8E8E93] hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {[
                { label: 'Off', mins: 0 },
                { label: '15 Minutes', mins: 15 },
                { label: '30 Minutes', mins: 30 },
                { label: '60 Minutes', mins: 60 },
                { label: '90 Minutes', mins: 90 },
              ].map((opt) => (
                <button
                  key={opt.mins}
                  type="button"
                  onClick={() => {
                    setSleepExpiredNotice(false);
                    setSleepSecondsLeft(opt.mins === 0 ? null : opt.mins * 60);
                    setIsSleepMenuOpen(false);
                  }}
                  className="py-2.5 px-3 rounded-full bg-[#1C1C23] hover:bg-[#0066CC] text-xs font-semibold text-white border border-white/10 transition-colors cursor-pointer"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 8. Kids Safe Mode PIN Lock Modal */}
      {kidsPinModalMode && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setKidsPinModalMode(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs rounded-3xl bg-[#14141A] border border-white/15 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Lock size={15} className="text-[#30D158]" />
                <span>
                  {kidsPinModalMode === 'lock' ? 'Enable Kids Safe Mode' : 'Unlock Full Guide'}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setKidsPinModalMode(null)}
                className="p-1.5 rounded-full hover:bg-white/10 text-[#8E8E93] hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-[#AEAEB2]">
              {kidsPinModalMode === 'lock'
                ? 'Set a 4-digit PIN to restrict Bengal TV to Cartoons, Kids, Education, and Science channels.'
                : 'Enter your 4-digit PIN to restore all broadcast channels.'}
            </p>
            <input
              type="password"
              inputMode="numeric"
              maxLength={4}
              value={kidsPinInput}
              onChange={(e) => {
                setKidsPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                setKidsPinError('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleConfirmKidsPin();
              }}
              placeholder="••••"
              className="w-full bg-[#0A0A0C] border border-white/15 rounded-2xl px-4 py-3 text-center font-mono text-xl tracking-[0.5em] text-white focus:outline-none focus:border-[#30D158]"
              autoFocus
            />
            {kidsPinError && <div className="text-xs text-[#FF453A] text-center">{kidsPinError}</div>}
            <button
              type="button"
              onClick={handleConfirmKidsPin}
              className="w-full py-2.5 rounded-full bg-[#30D158] hover:bg-[#34D399] text-black font-bold text-xs cursor-pointer transition-colors"
            >
              {kidsPinModalMode === 'lock' ? 'Set PIN & Lock' : 'Verify & Unlock'}
            </button>
          </div>
        </div>
      )}

      {/* 9. Saved Broadcast Moments Modal */}
      {isBookmarksModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setIsBookmarksModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-3xl bg-[#14141A] border border-white/15 p-5 shadow-2xl space-y-4 max-h-[80vh] flex flex-col"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookmarkCheck size={16} className="text-[#3898FF]" />
                <h3 className="text-sm font-bold text-white">
                  Saved Broadcast Moments ({clipBookmarks.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsBookmarksModalOpen(false)}
                className="p-1.5 rounded-full hover:bg-white/10 text-[#8E8E93] hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {clipBookmarks.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#8E8E93]">
                  No moments saved yet. Tap Bookmark during any broadcast to save a jump link.
                </div>
              ) : (
                clipBookmarks.map((bm) => (
                  <div
                    key={bm.id}
                    className="p-3 rounded-2xl bg-[#1C1C24] border border-white/10 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">
                        {bm.programTitle}
                      </div>
                      <div className="text-[11px] text-[#AEAEB2] truncate mt-0.5">
                        {bm.channelTitle} ·{' '}
                        {bm.offsetSec > 0 ? `DVR -${formatOffset(bm.offsetSec)}` : 'Live Point'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          const ch = effectiveChannels.find((c) => c.id === bm.channelId);
                          if (ch) {
                            onSelectChannel(ch);
                          }
                          setIsBookmarksModalOpen(false);
                        }}
                        className="px-2.5 py-1 rounded-full bg-[#0066CC] hover:bg-[#0A84FF] text-[11px] font-semibold text-white cursor-pointer"
                      >
                        Tune
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const shareUrl = `${window.location.origin}/?watch=${encodeURIComponent(
                            bm.channelId
                          )}`;
                          navigator.clipboard?.writeText(shareUrl).catch(() => {});
                          setCopiedBookmarkId(bm.id);
                          setTimeout(() => setCopiedBookmarkId(null), 1500);
                        }}
                        className="p-1.5 rounded-full bg-white/10 hover:bg-white/20 text-[#E5E5EA] cursor-pointer"
                        title="Copy Share Link"
                      >
                        {copiedBookmarkId === bm.id ? (
                          <Check size={12} className="text-[#30D158]" />
                        ) : (
                          <Copy size={12} />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBookmark(bm.id)}
                        className="p-1.5 rounded-full bg-white/10 hover:bg-[#FF453A]/20 text-[#8E8E93] hover:text-[#FF453A] cursor-pointer"
                        title="Delete Bookmark"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* 10. Multi-View Newsroom Grid */}
      {isMultiViewOpen && (
        <Suspense fallback={null}>
          <MultiViewModal
            channels={effectiveChannels}
            initialChannel={activeChannel}
            onSelectSingle={(ch) => onSelectChannel(ch)}
            onClose={() => setIsMultiViewOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
