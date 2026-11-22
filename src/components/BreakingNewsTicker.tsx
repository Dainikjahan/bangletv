import { useState, useEffect, useCallback } from 'react';
import {
  Pause,
  Play,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  X,
  Clock,
  Globe,
} from 'lucide-react';

export interface NewsHeadline {
  id: string;
  title: string;
  summary: string;
  source: string;
  category: string;
  publishedAt: string;
  isLiveApi?: boolean;
}

const STATIC_BREAKING_HEADLINES: NewsHeadline[] = [
  {
    id: 'static-en-1',
    title: 'UN Humanitarian Agencies Expand Clean Water & Medical Corridors Across South Asia and East Africa',
    summary:
      'Field coordination teams report mobile solar desalination units and community health clinics reaching over 1.4 million displaced residents.',
    source: 'Humanitarian Wire',
    category: 'Global Relief',
    publishedAt: '8m ago',
  },
  {
    id: 'static-en-2',
    title: 'Global Renewable Energy & Climate Adaptation Funds Reach New International Commitments',
    summary:
      'Coastal and climate-vulnerable communities gain expanded investment for clean water systems and resilient solar microgrids.',
    source: 'Bengal TV Desk',
    category: 'Climate & Relief',
    publishedAt: '14m ago',
  },
  {
    id: 'static-en-3',
    title: 'Next-Generation Cyclone & Monsoon Satellites Improve Early Warning Lead Times Across Bay of Bengal',
    summary:
      'High-resolution atmospheric telemetry now delivers 10-minute interval storm tracking to coastal emergency broadcasters and civic shelters.',
    source: 'Science & Climate Desk',
    category: 'Public Safety',
    publishedAt: '22m ago',
  },
  {
    id: 'static-en-4',
    title: 'Rural Digital Education & Public Health Documentary Series Launches Across Open IPTV Network',
    summary:
      'Verified science and civic health programming expands access for remote community learning centers worldwide.',
    source: 'Education Desk',
    category: 'Public Service',
    publishedAt: '31m ago',
  },
];

const RSS_ENDPOINT = {
  url: 'https://api.rss2json.com/v1/api.json?rss_url=https://feeds.bbci.co.uk/news/world/rss.xml',
  source: 'BBC World',
  category: 'World Dispatch',
};

function stripHtml(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
}

function formatPubTime(pubDate?: string): string {
  if (!pubDate) return 'Just now';
  try {
    const parsed = new Date(pubDate.replace(' ', 'T') + (pubDate.includes('Z') ? '' : 'Z'));
    if (Number.isNaN(parsed.getTime())) return pubDate.slice(0, 16);
    const diffMin = Math.max(1, Math.floor((Date.now() - parsed.getTime()) / 60000));
    if (diffMin < 60) {
      return `${diffMin}m ago`;
    }
    const diffHr = Math.floor(diffMin / 60);
    if (diffHr < 24) {
      return `${diffHr}h ago`;
    }
    return parsed.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
    });
  } catch {
    return 'Live Update';
  }
}

export default function BreakingNewsTicker() {
  const [headlines, setHeadlines] = useState<NewsHeadline[]>(STATIC_BREAKING_HEADLINES);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isFetching, setIsFetching] = useState<boolean>(false);
  const [usingLiveFeed, setUsingLiveFeed] = useState<boolean>(false);
  const [selectedItem, setSelectedItem] = useState<NewsHeadline | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number>(0);
  const [clockText, setClockText] = useState<string>(() => new Date().toTimeString().slice(0, 8));

  useEffect(() => {
    const interval = setInterval(() => {
      setClockText(new Date().toTimeString().slice(0, 8));
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const fetchBreakingNews = useCallback(async () => {
    setIsFetching(true);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const res = await fetch(RSS_ENDPOINT.url, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data?.status !== 'ok' || !Array.isArray(data.items)) {
        throw new Error('Invalid feed payload');
      }
      const liveItems: NewsHeadline[] = data.items
        .slice(0, 10)
        .map((item: any, idx: number): NewsHeadline => ({
          id: `live-en-${idx}-${(item.guid || item.title || idx).toString().slice(-10)}`,
          title: stripHtml(item.title || ''),
          summary:
            stripHtml(item.description || item.content || '') ||
            'Live wire dispatch fetched from international broadcast newsroom.',
          source: RSS_ENDPOINT.source,
          category: RSS_ENDPOINT.category,
          publishedAt: formatPubTime(item.pubDate),
          isLiveApi: true,
        }))
        .filter((i: NewsHeadline) => i.title.length > 4);

      if (liveItems.length > 0) {
        setHeadlines(liveItems);
        setUsingLiveFeed(true);
      } else {
        setHeadlines(STATIC_BREAKING_HEADLINES);
        setUsingLiveFeed(false);
      }
    } catch {
      setHeadlines(STATIC_BREAKING_HEADLINES);
      setUsingLiveFeed(false);
    } finally {
      clearTimeout(timer);
      setIsFetching(false);
    }
  }, []);

  useEffect(() => {
    fetchBreakingNews();
    const refreshTimer = setInterval(fetchBreakingNews, 5 * 60 * 1000);
    return () => clearInterval(refreshTimer);
  }, [fetchBreakingNews]);

  const handleStepHeadline = (delta: number) => {
    setIsPaused(true);
    const next = (focusedIndex + delta + headlines.length) % headlines.length;
    setFocusedIndex(next);
    setSelectedItem(headlines[next]);
  };

  return (
    <section
      aria-label="Breaking News Ticker"
      className="w-full bg-[#0D0D10] border-y border-[#202024] text-[#F5F5F7] select-none"
    >
      <div className="flex items-stretch min-h-[40px] text-xs overflow-hidden">
        {/* Left Live Breaking Label */}
        <div className="bg-[#D70015] text-white px-3.5 sm:px-4 flex items-center gap-2 shrink-0 font-semibold tracking-tight">
          <span
            className="w-2 h-2 rounded-full bg-white animate-live-pulse shrink-0"
            aria-hidden="true"
          />
          <span className="whitespace-nowrap text-[11px] sm:text-xs font-bold">
            BREAKING
          </span>
          <span className="hidden md:inline text-white/75">·</span>
          <span className="hidden md:inline text-[10px] font-mono text-white/95 whitespace-nowrap">
            {usingLiveFeed ? 'LIVE WIRE' : 'NEWS DESK'}
          </span>
        </div>

        {/* Center Scrolling Track */}
        <div className="relative flex-1 overflow-hidden flex items-center bg-[#0D0D10]">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-[#0D0D10] to-transparent z-10"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-[#0D0D10] to-transparent z-10"
          />

          <div
            className={`animate-ticker-seamless items-center py-1.5 ${
              isPaused || selectedItem ? 'is-paused' : ''
            }`}
          >
            {[0, 1].map((copyIdx) => (
              <div
                key={copyIdx}
                aria-hidden={copyIdx === 1 ? 'true' : undefined}
                className="flex items-center shrink-0"
              >
                {headlines.map((item, idx) => (
                  <button
                    key={`${copyIdx}-${item.id}`}
                    type="button"
                    onClick={() => {
                      setFocusedIndex(idx);
                      setSelectedItem((curr) => (curr?.id === item.id ? null : item));
                    }}
                    className="group inline-flex items-center gap-2 px-5 py-1 text-left hover:text-[#3898FF] focus-visible:outline-none focus-visible:text-[#3898FF] transition-colors cursor-pointer whitespace-nowrap"
                    title="Click to read dispatch summary"
                  >
                    <span className="text-[11px] text-[#3898FF] font-semibold">
                      {item.source}
                    </span>
                    <span className="text-[#52525B]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-xs sm:text-[13px] font-medium text-white group-hover:text-[#3898FF] transition-colors">
                      {item.title}
                    </span>
                    <span className="text-[#52525B]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[#A1A1A6]">
                      {item.publishedAt}
                    </span>
                    <span className="ml-4 text-[#3F3F46]" aria-hidden="true">
                      •
                    </span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* Right Controls & Studio Clock */}
        <div className="bg-[#0D0D10] border-l border-[#202024] px-2.5 sm:px-3 flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => handleStepHeadline(-1)}
            className="p-1.5 text-[#A1A1A6] hover:text-white hover:bg-[#1C1C1F] rounded-md transition-colors cursor-pointer"
            aria-label="Previous headline"
          >
            <ChevronLeft size={14} />
          </button>

          <button
            type="button"
            onClick={() => setIsPaused((prev) => !prev)}
            className="p-1.5 text-[#A1A1A6] hover:text-white hover:bg-[#1C1C1F] rounded-md transition-colors cursor-pointer"
            aria-label={isPaused ? 'Resume ticker' : 'Pause ticker'}
          >
            {isPaused ? <Play size={13} /> : <Pause size={13} />}
          </button>

          <button
            type="button"
            onClick={() => handleStepHeadline(1)}
            className="p-1.5 text-[#A1A1A6] hover:text-white hover:bg-[#1C1C1F] rounded-md transition-colors cursor-pointer"
            aria-label="Next headline"
          >
            <ChevronRight size={14} />
          </button>

          <button
            type="button"
            onClick={fetchBreakingNews}
            disabled={isFetching}
            className="p-1.5 text-[#A1A1A6] hover:text-[#3898FF] hover:bg-[#1C1C1F] rounded-md transition-colors disabled:opacity-50 cursor-pointer"
            aria-label="Refresh breaking news"
          >
            <RefreshCw size={13} className={isFetching ? 'animate-spin text-[#3898FF]' : ''} />
          </button>

          <div className="hidden lg:flex items-center gap-1.5 pl-2 ml-1 border-l border-[#202024] text-[11px] font-mono tabular-nums text-[#A1A1A6] whitespace-nowrap">
            <Clock size={12} className="text-[#71717A] shrink-0" />
            <span>{clockText}</span>
          </div>
        </div>
      </div>

      {/* Expandable Inline Headline Summary */}
      {selectedItem && (
        <div className="bg-[#121214] border-t border-[#202024] px-4 sm:px-6 py-3.5 flex items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-[11px] text-[#A1A1A6] flex-wrap">
              <span className="inline-flex items-center gap-1 text-[#3898FF] font-semibold">
                <Globe size={12} />
                <span>{selectedItem.source}</span>
              </span>
              <span aria-hidden="true">·</span>
              <span>{selectedItem.category}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{selectedItem.publishedAt}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-[#71717A]">
                {focusedIndex + 1}/{headlines.length}
              </span>
            </div>
            <h3 className="text-sm font-bold text-white leading-snug">
              {selectedItem.title}
            </h3>
            <p className="text-xs text-[#A1A1A6] leading-relaxed max-w-4xl">
              {selectedItem.summary}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setSelectedItem(null)}
            className="p-1.5 text-[#A1A1A6] hover:text-white hover:bg-[#1C1C1F] rounded-lg transition-colors shrink-0 cursor-pointer"
            aria-label="Close headline summary"
          >
            <X size={15} />
          </button>
        </div>
      )}
    </section>
  );
}
