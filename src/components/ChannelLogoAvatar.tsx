import { useEffect, useState } from 'react';
import type { BroadcastItem } from '../types/broadcast';

interface ChannelLogoAvatarProps {
  channel: Pick<BroadcastItem, 'id' | 'title' | 'logoUrl' | 'sourceNetwork'>;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

const CHANNEL_BRAND_PRESETS: Record<string, { code: string; bg: string; fg: string }> = {
  'ch-bengal-tv-flagship': { code: 'BTV', bg: '#0066CC', fg: '#FFFFFF' },
  'ch-abc-news-live-us': { code: 'ABC', bg: '#0F172A', fg: '#FFFFFF' },
  'ch-abc-news-us': { code: 'ABC', bg: '#0F172A', fg: '#FFFFFF' },
  'ch-somoy-tv': { code: 'SOMOY', bg: '#B91C1C', fg: '#FFFFFF' },
  'ch-jamuna-tv': { code: 'JMN', bg: '#1D4ED8', fg: '#FFFFFF' },
  'ch-ekattor-tv': { code: '71', bg: '#047857', fg: '#FFFFFF' },
  'ch-independent-tv': { code: 'IND', bg: '#0E7490', fg: '#FFFFFF' },
  'ch-channel-24': { code: 'C24', bg: '#C2410C', fg: '#FFFFFF' },
  'ch-dbc-news': { code: 'DBC', bg: '#1E3A8A', fg: '#FFFFFF' },
  'ch-atn-news': { code: 'ATN', bg: '#991B1B', fg: '#FFFFFF' },
  'ch-news24-bd': { code: 'N24', bg: '#111827', fg: '#FBBF24' },
  'ch-bbc-bangla': { code: 'BBC', bg: '#991B1B', fg: '#FFFFFF' },
  'ch-bbc-news-uk': { code: 'BBC', bg: '#991B1B', fg: '#FFFFFF' },
  'ch-bbc-earth-doc': { code: 'EARTH', bg: '#166534', fg: '#FFFFFF' },
  'ch-newsmax-2-us-live': { code: 'NMAX', bg: '#1E40AF', fg: '#FFFFFF' },
  'ch-channel-s-uk': { code: 'CH S', bg: '#4338CA', fg: '#FFFFFF' },
  'ch-deshebideshe-na': { code: 'DBTV', bg: '#0F766E', fg: '#FFFFFF' },
  'ch-btv-public': { code: 'BTV', bg: '#15803D', fg: '#FFFFFF' },
  'ch-cbs-news-us': { code: 'CBS', bg: '#1E293B', fg: '#FFFFFF' },
  'ch-pbs-newshour': { code: 'PBS', bg: '#1D4ED8', fg: '#FFFFFF' },
  'ch-frontline-pbs': { code: 'FRNT', bg: '#18181B', fg: '#FFFFFF' },
  'ch-nbc-news-us': { code: 'NBC', bg: '#312E81', fg: '#FFFFFF' },
  'ch-bloomberg-us': { code: 'BBG', bg: '#18181B', fg: '#FFFFFF' },
  'ch-voa-scripps': { code: 'VOA', bg: '#0369A1', fg: '#FFFFFF' },
  'ch-yahoo-finance-us': { code: 'Y!F', bg: '#5B21B6', fg: '#FFFFFF' },
  'ch-sky-news-uk': { code: 'SKY', bg: '#B91C1C', fg: '#FFFFFF' },
  'ch-dw-news-eu': { code: 'DW', bg: '#0057A8', fg: '#FFFFFF' },
  'ch-dw-documentary': { code: 'DWD', bg: '#0369A1', fg: '#FFFFFF' },
  'ch-france24-eu': { code: 'F24', bg: '#0284C7', fg: '#FFFFFF' },
  'ch-euronews-eu': { code: 'EURO', bg: '#0F172A', fg: '#FFFFFF' },
  'ch-aljazeera-global': { code: 'AJE', bg: '#B45309', fg: '#FFFFFF' },
  'ch-trt-nhk-global': { code: 'TRT', bg: '#0E7490', fg: '#FFFFFF' },
  'ch-un-humanitarian': { code: 'UN', bg: '#0284C7', fg: '#FFFFFF' },
  'ch-hrw-dispatch': { code: 'HRW', bg: '#1E293B', fg: '#FFFFFF' },
  'ch-nasa-earth-science': { code: 'NASA', bg: '#0B3D91', fg: '#FFFFFF' },
  'ch-discovery-global': { code: 'DISC', bg: '#0369A1', fg: '#FFFFFF' },
  'ch-national-geographic': { code: 'NATGEO', bg: '#CA8A04', fg: '#111827' },
  'ch-smithsonian-selects': { code: 'SMTH', bg: '#0F766E', fg: '#FFFFFF' },
  'ch-wildearth-doc': { code: 'WILD', bg: '#15803D', fg: '#FFFFFF' },
  'ch-history-channel': { code: 'HIST', bg: '#991B1B', fg: '#FBBF24' },
  'ch-history-hit': { code: 'HHIT', bg: '#78350F', fg: '#FFFFFF' },
  'ch-autentic-history': { code: 'AUTH', bg: '#334155', fg: '#FFFFFF' },
  'ch-red-bull-tv': { code: 'RBTV', bg: '#1D4ED8', fg: '#FFFFFF' },
  'ch-fifa-plus': { code: 'FIFA+', bg: '#0F172A', fg: '#FFFFFF' },
  'ch-olympic-channel': { code: 'OLY', bg: '#0284C7', fg: '#FFFFFF' },
  'ch-cbs-sports-golazo': { code: 'GOLAZO', bg: '#1E3A8A', fg: '#FFFFFF' },
  'ch-bein-sports-xtra': { code: 'beIN', bg: '#5B21B6', fg: '#FFFFFF' },
  'ch-cartoon-network': { code: 'CN', bg: '#111827', fg: '#FFFFFF' },
  'ch-pbs-kids': { code: 'PBSK', bg: '#65A30D', fg: '#FFFFFF' },
  'ch-classic-arts': { code: 'ARTS', bg: '#4338CA', fg: '#FFFFFF' },
  'ch-the-archive-classics': { code: 'ARCH', bg: '#3F3F46', fg: '#FFFFFF' },
  'ch-tvs-classic-movies': { code: 'CLASS', bg: '#7C2D12', fg: '#FFFFFF' },
};

const FALLBACK_PALETTE = [
  '#1D4ED8',
  '#0F766E',
  '#B91C1C',
  '#4338CA',
  '#B45309',
  '#0369A1',
  '#166534',
  '#334155',
];

function buildFallbackBrand(channel: Pick<BroadcastItem, 'id' | 'title' | 'sourceNetwork'>) {
  const preset = CHANNEL_BRAND_PRESETS[channel.id];
  if (preset) return preset;

  const cleanWords = (channel.title || channel.sourceNetwork || 'TV')
    .replace(/\(.*?\)/g, '')
    .trim()
    .split(/[\s\-:·]+/)
    .filter((w) => /[a-zA-Z0-9]/.test(w));

  let code = 'TV';
  if (cleanWords.length >= 2) {
    code = `${cleanWords[0].slice(0, 1)}${cleanWords[1].slice(0, 1)}`.toUpperCase();
  } else if (cleanWords.length === 1) {
    code = cleanWords[0].slice(0, 3).toUpperCase();
  }

  let hash = 0;
  const seed = channel.id || channel.title || 'tv';
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }

  return {
    code,
    bg: FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length],
    fg: '#FFFFFF',
  };
}

export default function ChannelLogoAvatar({
  channel,
  size = 'md',
  className = '',
}: ChannelLogoAvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [channel.id, channel.logoUrl]);

  const sizeClass =
    size === 'sm'
      ? 'w-7 h-7 rounded-full text-[9px]'
      : size === 'lg'
      ? 'w-11 h-11 rounded-full text-xs'
      : 'w-8 h-8 rounded-full text-[10px]';

  const isBengalEmblem =
    channel.id === 'ch-bengal-tv-flagship' ||
    Boolean(channel.logoUrl?.includes('bengal_tv_seamless_badge')) ||
    Boolean(channel.logoUrl?.includes('bengal_tv_badge_fullbleed')) ||
    Boolean(channel.logoUrl?.includes('bengal_tv_round_emblem')) ||
    Boolean(channel.logoUrl?.includes('bengal-tv-logo.jpg'));

  const isWhiteMonochromeLogo = Boolean(channel.logoUrl?.includes('autentichistory_white'));

  if (channel.logoUrl && !failed) {
    return (
      <div
        className={`${sizeClass} ${
          isBengalEmblem
            ? 'bg-transparent ring-1 ring-white/25 shadow-xs'
            : isWhiteMonochromeLogo
            ? 'bg-[#1E293B] ring-1 ring-white/25 shadow-xs'
            : 'bg-white/95 ring-1 ring-white/15 shadow-xs'
        } flex items-center justify-center overflow-hidden shrink-0 ${className}`}
      >
        <img
          src={channel.logoUrl}
          alt={`${channel.title} logo`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setFailed(true)}
          onLoad={(e) => {
            // Google favicons returns a tiny 16x16 generic globe when no icon exists
            if (
              channel.logoUrl?.includes('google.com/s2/favicons') &&
              e.currentTarget.naturalWidth > 0 &&
              e.currentTarget.naturalWidth <= 16
            ) {
              setFailed(true);
            }
          }}
          className={
            isBengalEmblem
              ? 'w-full h-full object-cover scale-[1.04]'
              : 'w-full h-full object-contain p-1'
          }
        />
      </div>
    );
  }

  const brand = buildFallbackBrand(channel);

  return (
    <div
      aria-label={`${channel.title} badge`}
      style={{ backgroundColor: brand.bg, color: brand.fg }}
      className={`${sizeClass} border border-white/15 flex items-center justify-center font-extrabold tracking-tight shrink-0 select-none ${className}`}
    >
      <span className="truncate px-0.5">{brand.code}</span>
    </div>
  );
}
