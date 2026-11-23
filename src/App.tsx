import { useState, useEffect, useMemo, useCallback, useRef, lazy, Suspense } from 'react';
import type { User } from 'firebase/auth';
import { Tv, Layers, Upload, Scale, UserCheck, Cloud, Globe, BellRing, X } from 'lucide-react';

import {
  BroadcastItem,
  isVisibleInPublicGuide,
  LicenceType,
  RightsAuditAction,
  RightsAuditLogEntry,
  UserRole,
} from './types/broadcast';
import {
  PRELOADED_IPTV_CHANNELS,
  BENGAL_TV_OFFICIAL_LOGO,
} from './data/iptvChannels';
import {
  subscribeAuthState,
  getUserRoleFromAuth,
  getContributorProfile,
  subscribePublicBroadcasts,
  subscribeCommunityBroadcasts,
  subscribeRightsLedger,
  subscribeRightsAuditLogs,
  upsertRightsLedgerEntry,
  approveRightsLedgerEntry,
  updateRightsLedgerMetadata,
  recordRightsAuditLog,
  type ContributorProfile,
  type PublishedBroadcastDoc,
  type RightsLedgerDoc,
} from './firebase';
import TvViewerConsole from './components/TvViewerConsole';
import { PWAInstallButton, OfflineIndicator } from './components/PWAInstallButton';
import {
  mapPublishedDocToBroadcastItem,
  type BroadcastRightsOverride,
  type BroadcastRightsSubmission,
} from './utils/broadcastMapper';
import type { RightsLedgerUpdatePayload } from './components/RightsLedger';
import type { ProgramReminder } from './components/EpgGrid';

const EpgGrid = lazy(() => import('./components/EpgGrid'));
const M3uXmltvManager = lazy(() => import('./components/M3uXmltvManager'));
const ConstitutionViewer = lazy(() => import('./components/ConstitutionViewer'));
const TurbiflyDomainHub = lazy(() => import('./components/TurbiflyDomainHub'));
const RightsLedger = lazy(() => import('./components/RightsLedger'));
const CommunityBroadcastStudio = lazy(
  () => import('./components/CommunityBroadcastStudio')
);
const MiniFloatingPlayer = lazy(() => import('./components/MiniFloatingPlayer'));

function SectionLoadingFallback({ label }: { label: string }) {
  return (
    <div className="flex-1 flex items-center justify-center py-24 px-4">
      <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white border border-[#E5E5EA] text-xs font-semibold text-[#6E6E73] shadow-2xs">
        <span className="w-3.5 h-3.5 rounded-full border-2 border-[#0066CC] border-t-transparent animate-spin" />
        <span>{label}</span>
      </div>
    </div>
  );
}

function ModalLoadingFallback() {
  return (
    <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[#141418] border border-[#282832] text-xs font-semibold text-[#F5F5F7] shadow-xl">
        <span className="w-3.5 h-3.5 rounded-full border-2 border-[#3390EC] border-t-transparent animate-spin" />
        <span>Loading module...</span>
      </div>
    </div>
  );
}

type NavigationTab = 'tv' | 'studio' | 'charter' | 'rights-ledger';

const STORAGE_KEY_CHANNELS = 'bengaltv_editorial_channels_v6';
const STORAGE_KEY_RIGHTS_OVERRIDES = 'bengaltv_rights_overrides_v1';
const STORAGE_KEY_STUDIO_SUBMISSIONS = 'bengaltv_studio_submissions_v1';
const STORAGE_KEY_RIGHTS_AUDIT_LOGS = 'bengaltv_rights_audit_logs_v1';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavigationTab>('tv');

  // Core + user-imported M3U channels (free of legacy Indian channel overrides)
  const [baseChannels, setBaseChannels] = useState<BroadcastItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_CHANNELS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const valid = parsed.filter(
            (c: any) =>
              c &&
              typeof c === 'object' &&
              typeof c.id === 'string' &&
              typeof c.videoUrl === 'string'
          );
          if (valid.length > 0) {
            // Ensure flagship Bengal TV, preloaded networks, and rights metadata stay synced while merging new channels
            const preloadedById = new Map(PRELOADED_IPTV_CHANNELS.map((p) => [p.id, p]));
            const hydrated = valid.map((ch: BroadcastItem) => {
              const target =
                ch.id === 'ch-abp-ananda-live' || ch.id === 'ch-kolkata-tv'
                  ? PRELOADED_IPTV_CHANNELS[1]
                  : ch;
              const fallback = preloadedById.get(target.id);
              const validLicenceType: LicenceType | '' =
                target.licenceType === 'OWNED' ||
                target.licenceType === 'PARTNER' ||
                target.licenceType === 'PUBLIC'
                  ? target.licenceType
                  : fallback?.licenceType || '';
              const withRights: BroadcastItem = {
                ...target,
                title: fallback?.title || target.title,
                category: fallback?.category || target.category,
                categoryLabel: fallback?.categoryLabel || target.categoryLabel,
                description: fallback?.description || target.description,
                currentProgramTitle:
                  fallback?.currentProgramTitle || target.currentProgramTitle,
                logoUrl: fallback?.logoUrl || target.logoUrl,
                streamType: fallback?.streamType || target.streamType,
                videoUrl: fallback?.videoUrl || target.videoUrl,
                hlsUrl: fallback?.hlsUrl ?? target.hlsUrl,
                backupStreams: fallback?.backupStreams ?? target.backupStreams,
                youtubeId: fallback?.youtubeId ?? target.youtubeId,
                backupYoutubeIds: fallback?.backupYoutubeIds ?? target.backupYoutubeIds,
                youtubeChannelId: fallback?.youtubeChannelId ?? target.youtubeChannelId,
                classificationTaxonomy:
                  fallback?.classificationTaxonomy || target.classificationTaxonomy,
                rightsHolder:
                  target.rightsHolder !== undefined
                    ? target.rightsHolder
                    : (fallback?.rightsHolder ?? ''),
                licenceType: validLicenceType,
                licenceUrl:
                  target.licenceUrl !== undefined
                    ? target.licenceUrl
                    : (fallback?.licenceUrl ?? ''),
                territory: target.territory ?? fallback?.territory ?? target.location ?? 'Global',
                expiry:
                  target.expiry !== undefined
                    ? target.expiry
                    : (fallback?.expiry ?? ''),
              };
              if (withRights.id === 'ch-bengal-tv-flagship') {
                return {
                  ...withRights,
                  title: PRELOADED_IPTV_CHANNELS[0].title,
                  logoUrl: BENGAL_TV_OFFICIAL_LOGO,
                  videoUrl: PRELOADED_IPTV_CHANNELS[0].videoUrl,
                  hlsUrl: PRELOADED_IPTV_CHANNELS[0].hlsUrl,
                  backupStreams: PRELOADED_IPTV_CHANNELS[0].backupStreams,
                };
              }
              return withRights;
            });

            const existingIds = new Set(hydrated.map((item) => item.id));
            const newlyAddedPreloaded = PRELOADED_IPTV_CHANNELS.filter(
              (preloaded) => !existingIds.has(preloaded.id)
            );
            return [...hydrated, ...newlyAddedPreloaded];
          }
        }
      }
    } catch {}
    return PRELOADED_IPTV_CHANNELS;
  });

  // Rights overrides & studio submissions (REVIEW -> Editor approval workflow)
  const [rightsOverrides, setRightsOverrides] = useState<Record<string, BroadcastRightsOverride>>(
    () => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY_RIGHTS_OVERRIDES);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        }
      } catch {}
      return {};
    }
  );

  const [localStudioSubmissions, setLocalStudioSubmissions] = useState<BroadcastItem[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_STUDIO_SUBMISSIONS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [localAuditLogs, setLocalAuditLogs] = useState<RightsAuditLogEntry[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_RIGHTS_AUDIT_LOGS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  // Firebase Auth, Custom Claims Role & Contributor Profile state
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<UserRole>('viewer');
  const [contributorProfile, setContributorProfile] = useState<ContributorProfile | null>(null);
  const [publicBroadcasts, setPublicBroadcasts] = useState<PublishedBroadcastDoc[]>([]);
  const [communityBroadcasts, setCommunityBroadcasts] = useState<PublishedBroadcastDoc[]>([]);
  const [firestoreRightsDocs, setFirestoreRightsDocs] = useState<RightsLedgerDoc[]>([]);
  const [firestoreAuditLogs, setFirestoreAuditLogs] = useState<RightsAuditLogEntry[]>([]);

  const canAccessRightsLedger = userRole === 'admin' || userRole === 'editor';

  const redirectHome = useCallback(() => {
    setActiveTab('tv');
  }, []);

  useEffect(() => {
    if (activeTab === 'rights-ledger' && !canAccessRightsLedger) {
      redirectHome();
    }
  }, [activeTab, canAccessRightsLedger, redirectHome]);

  useEffect(() => {
    const unsubAuth = subscribeAuthState(async (user) => {
      setCurrentUser(user);
      if (user) {
        const resolvedRole = await getUserRoleFromAuth(user);
        setUserRole(resolvedRole);
        setIsAuthReady(true);
        try {
          const profile = await getContributorProfile(user.uid);
          setContributorProfile(profile);
        } catch {
          setContributorProfile(null);
        }
      } else {
        setUserRole('viewer');
        setIsAuthReady(true);
        setContributorProfile(null);
        setCommunityBroadcasts([]);
        setFirestoreRightsDocs([]);
        setFirestoreAuditLogs([]);
      }
    });
    return () => unsubAuth();
  }, []);

  // Subscribe to AI-vetted Global Public Broadcasts once auth readiness is established
  useEffect(() => {
    if (!isAuthReady) return;
    const unsubPublic = subscribePublicBroadcasts((items) => {
      setPublicBroadcasts(items);
    });
    return () => unsubPublic();
  }, [isAuthReady]);

  // Subscribe to AI-vetted Community-Scoped Broadcasts for signed-in contributor's desk
  useEffect(() => {
    if (!currentUser || !contributorProfile?.communityId) {
      setCommunityBroadcasts((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const unsubComm = subscribeCommunityBroadcasts(
      contributorProfile.communityId,
      (items) => {
        setCommunityBroadcasts(items);
      }
    );
    return () => unsubComm();
  }, [currentUser, contributorProfile?.communityId]);

  // Subscribe to Rights Ledger & Audit Logs strictly for editor & admin roles
  useEffect(() => {
    if (!isAuthReady || !currentUser || !canAccessRightsLedger) {
      setFirestoreRightsDocs((prev) => (prev.length === 0 ? prev : []));
      setFirestoreAuditLogs((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const unsubLedger = subscribeRightsLedger((docs) => {
      setFirestoreRightsDocs(docs);
    });
    const unsubAudit = subscribeRightsAuditLogs((logs) => {
      setFirestoreAuditLogs(logs);
    });
    return () => {
      unsubLedger();
      unsubAudit();
    };
  }, [isAuthReady, currentUser, canAccessRightsLedger]);

  const handleSubmitBroadcastRights = useCallback(
    (submission: BroadcastRightsSubmission) => {
      const enforceReview =
        userRole !== 'editor' &&
        userRole !== 'admin' &&
        (submission.requiresReview ||
          submission.requestedLicenceType === 'OWNED' ||
          submission.requestedLicenceType === 'PARTNER');

      const resolvedRightsStatus = enforceReview ? ('REVIEW' as const) : ('APPROVED' as const);
      const resolvedLicenceType: LicenceType | '' = enforceReview
        ? ''
        : submission.requestedLicenceType;

      const override: BroadcastRightsOverride = {
        rightsHolder: submission.rightsHolder,
        licenceType: resolvedLicenceType,
        licenceUrl: submission.licenceUrl,
        territory: submission.territory,
        expiry: submission.expiry,
        rightsStatus: resolvedRightsStatus,
        requestedLicenceType: submission.requestedLicenceType,
      };

      setRightsOverrides((prev) => {
        const next = { ...prev, [submission.id]: override };
        try {
          localStorage.setItem(STORAGE_KEY_RIGHTS_OVERRIDES, JSON.stringify(next));
        } catch {}
        return next;
      });

      if (currentUser) {
        upsertRightsLedgerEntry({
          id: submission.id,
          authorId: currentUser.uid,
          title: submission.title,
          rightsHolder: submission.rightsHolder,
          licenceType: resolvedLicenceType,
          requestedLicenceType: submission.requestedLicenceType,
          licenceUrl: submission.licenceUrl,
          territory: submission.territory,
          expiry: submission.expiry,
          rightsStatus: resolvedRightsStatus,
        }).catch(() => {});
      } else {
        const isHls = submission.videoUrl.includes('.m3u8');
        const newItem: BroadcastItem = {
          id: submission.id,
          channelNumber: 800 + localStudioSubmissions.length + 1,
          title: submission.title,
          category: submission.category,
          categoryLabel: `${submission.communityName} · Studio Dispatch`,
          reporter: submission.authorName,
          location: submission.location,
          duration: 1800,
          videoUrl: submission.videoUrl,
          hlsUrl: isHls ? submission.videoUrl : undefined,
          streamType: isHls ? 'hls' : 'direct',
          sourceNetwork: submission.communityName,
          thumbnailUrl: '',
          logoUrl: BENGAL_TV_OFFICIAL_LOGO,
          regulatoryApproved: true,
          complianceScore: submission.complianceScore,
          uploadedAt: enforceReview ? 'Pending Rights Review' : 'Verified Studio Dispatch',
          views: 1,
          isLive: submission.category === 'LIVE_NEWS',
          description: submission.description,
          openSourceLicense: 'Bengal TV Verified Contributor Charter',
          ownerCommunityId: submission.communityId,
          communityName: submission.communityName,
          distributionScope: submission.distributionScope,
          rightsHolder: submission.rightsHolder,
          licenceType: resolvedLicenceType,
          licenceUrl: submission.licenceUrl,
          territory: submission.territory,
          expiry: submission.expiry,
          rightsStatus: resolvedRightsStatus,
          requestedLicenceType: submission.requestedLicenceType,
        };
        setLocalStudioSubmissions((prev) => {
          const next = [newItem, ...prev];
          try {
            localStorage.setItem(STORAGE_KEY_STUDIO_SUBMISSIONS, JSON.stringify(next));
          } catch {}
          return next;
        });
      }
    },
    [userRole, currentUser, localStudioSubmissions.length]
  );

  const appendAuditEntry = useCallback(
    (entry: {
      itemId: string;
      itemTitle: string;
      action: RightsAuditAction;
      licenceType: LicenceType | '';
      rightsHolder: string;
      expiry: string;
      note: string;
    }) => {
      if (userRole !== 'editor' && userRole !== 'admin') return;
      const actorRole = userRole;
      const actorUid = currentUser?.uid || 'editorial-session';
      const actorEmail = currentUser?.email || 'editor@bangletv.com';

      const newLog: RightsAuditLogEntry = {
        id: `audit-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        itemId: entry.itemId,
        itemTitle: entry.itemTitle,
        action: entry.action,
        actorUid,
        actorEmail,
        actorRole,
        licenceType: entry.licenceType,
        rightsHolder: entry.rightsHolder,
        expiry: entry.expiry,
        note: entry.note,
        createdAtIso: new Date().toISOString(),
      };

      setLocalAuditLogs((prev) => {
        const next = [newLog, ...prev].slice(0, 100);
        try {
          localStorage.setItem(STORAGE_KEY_RIGHTS_AUDIT_LOGS, JSON.stringify(next));
        } catch {}
        return next;
      });

      if (currentUser) {
        recordRightsAuditLog({
          itemId: entry.itemId,
          itemTitle: entry.itemTitle,
          action: entry.action,
          actorUid: currentUser.uid,
          actorEmail,
          actorRole,
          licenceType: entry.licenceType,
          rightsHolder: entry.rightsHolder,
          expiry: entry.expiry,
          note: entry.note,
        }).catch(() => {});
      }
    },
    [userRole, currentUser]
  );

  const handleApproveReviewItem = useCallback(
    (itemId: string, approvedLicenceType: LicenceType) => {
      if (userRole !== 'editor' && userRole !== 'admin') return;

      const matchedLocal =
        localStudioSubmissions.find((s) => s.id === itemId) ||
        baseChannels.find((s) => s.id === itemId);
      const matchedOverride = rightsOverrides[itemId];

      if (currentUser) {
        approveRightsLedgerEntry(itemId, approvedLicenceType, {
          authorId: currentUser.uid,
          title: matchedLocal?.title,
          rightsHolder: matchedOverride?.rightsHolder || matchedLocal?.rightsHolder,
          licenceUrl: matchedOverride?.licenceUrl || matchedLocal?.licenceUrl,
          territory: matchedOverride?.territory || matchedLocal?.territory,
          expiry: matchedOverride?.expiry || matchedLocal?.expiry,
        }).catch(() => {});
      }

      setRightsOverrides((prev) => {
        const existing = prev[itemId] || {};
        const next = {
          ...prev,
          [itemId]: {
            ...existing,
            licenceType: approvedLicenceType,
            requestedLicenceType: approvedLicenceType,
            rightsStatus: 'APPROVED' as const,
          },
        };
        try {
          localStorage.setItem(STORAGE_KEY_RIGHTS_OVERRIDES, JSON.stringify(next));
        } catch {}
        return next;
      });

      setLocalStudioSubmissions((prev) => {
        const next = prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                licenceType: approvedLicenceType,
                requestedLicenceType: approvedLicenceType,
                rightsStatus: 'APPROVED' as const,
              }
            : item
        );
        try {
          localStorage.setItem(STORAGE_KEY_STUDIO_SUBMISSIONS, JSON.stringify(next));
        } catch {}
        return next;
      });

      appendAuditEntry({
        itemId,
        itemTitle: matchedLocal?.title || itemId,
        action: 'APPROVED',
        licenceType: approvedLicenceType,
        rightsHolder: matchedOverride?.rightsHolder || matchedLocal?.rightsHolder || '',
        expiry: matchedOverride?.expiry || matchedLocal?.expiry || '',
        note: `Approved requested ${approvedLicenceType} licence for public broadcast.`,
      });
    },
    [userRole, currentUser, localStudioSubmissions, baseChannels, rightsOverrides, appendAuditEntry]
  );

  const handleUpdateRightsItem = useCallback(
    (item: BroadcastItem, update: RightsLedgerUpdatePayload) => {
      if (userRole !== 'editor' && userRole !== 'admin') return;

      const requestedType: LicenceType =
        update.licenceType || item.requestedLicenceType || 'PARTNER';

      const override: BroadcastRightsOverride = {
        rightsHolder: update.rightsHolder,
        licenceType: update.licenceType,
        licenceUrl: update.licenceUrl,
        territory: update.territory,
        expiry: update.expiry,
        rightsStatus: update.rightsStatus,
        requestedLicenceType: requestedType,
      };

      setRightsOverrides((prev) => {
        const next = { ...prev, [item.id]: override };
        try {
          localStorage.setItem(STORAGE_KEY_RIGHTS_OVERRIDES, JSON.stringify(next));
        } catch {}
        return next;
      });

      setLocalStudioSubmissions((prev) => {
        if (!prev.some((s) => s.id === item.id)) return prev;
        const next = prev.map((s) => (s.id === item.id ? { ...s, ...override } : s));
        try {
          localStorage.setItem(STORAGE_KEY_STUDIO_SUBMISSIONS, JSON.stringify(next));
        } catch {}
        return next;
      });

      if (currentUser) {
        updateRightsLedgerMetadata({
          id: item.id,
          authorId: currentUser.uid,
          title: item.title,
          rightsHolder: update.rightsHolder,
          licenceType: update.licenceType,
          requestedLicenceType: requestedType,
          licenceUrl: update.licenceUrl,
          territory: update.territory,
          expiry: update.expiry,
          rightsStatus: update.rightsStatus,
        }).catch(() => {});
      }

      const isRenewal = update.expiry !== item.expiry;
      appendAuditEntry({
        itemId: item.id,
        itemTitle: item.title,
        action: isRenewal ? 'RENEWED' : 'UPDATED',
        licenceType: update.licenceType,
        rightsHolder: update.rightsHolder,
        expiry: update.expiry,
        note: update.note,
      });
    },
    [userRole, currentUser, appendAuditEntry]
  );

  // Merge AI-approved global & community uploads and Firestore rights records seamlessly
  const mergedRightsOverrides = useMemo<Record<string, BroadcastRightsOverride>>(() => {
    const merged: Record<string, BroadcastRightsOverride> = { ...rightsOverrides };
    for (const rl of firestoreRightsDocs) {
      merged[rl.id] = {
        rightsHolder: rl.rightsHolder,
        licenceType: rl.licenceType,
        licenceUrl: rl.licenceUrl,
        territory: rl.territory,
        expiry: rl.expiry,
        rightsStatus: rl.rightsStatus,
        requestedLicenceType: rl.requestedLicenceType,
      };
    }
    return merged;
  }, [rightsOverrides, firestoreRightsDocs]);

  const mergedAuditLogs = useMemo<RightsAuditLogEntry[]>(() => {
    const byId = new Map<string, RightsAuditLogEntry>();
    for (const entry of localAuditLogs) byId.set(entry.id, entry);
    for (const entry of firestoreAuditLogs) byId.set(entry.id, entry);
    return Array.from(byId.values())
      .sort((a, b) => (b.createdAtIso || '').localeCompare(a.createdAtIso || ''))
      .slice(0, 100);
  }, [localAuditLogs, firestoreAuditLogs]);

  const channels = useMemo<BroadcastItem[]>(() => {
    const uploadedDocsMap = new Map<string, PublishedBroadcastDoc>();
    publicBroadcasts.forEach((doc) => uploadedDocsMap.set(doc.id, doc));
    communityBroadcasts.forEach((doc) => uploadedDocsMap.set(doc.id, doc));

    const uploadedItems = Array.from(uploadedDocsMap.values()).map((doc, idx) =>
      mapPublishedDocToBroadcastItem(doc, idx + 1, mergedRightsOverrides[doc.id])
    );
    const localItems = localStudioSubmissions.map((item) => {
      const ov = mergedRightsOverrides[item.id];
      return ov ? { ...item, ...ov } : item;
    });
    const hydratedBaseChannels = baseChannels.map((ch) => {
      const ov = mergedRightsOverrides[ch.id];
      return ov ? { ...ch, ...ov } : ch;
    });

    const mergedExtra = [...localItems, ...uploadedItems];
    if (mergedExtra.length === 0) return hydratedBaseChannels;
    return [hydratedBaseChannels[0], ...mergedExtra, ...hydratedBaseChannels.slice(1)];
  }, [baseChannels, publicBroadcasts, communityBroadcasts, localStudioSubmissions, mergedRightsOverrides]);

  const pendingReviewItems = useMemo<BroadcastItem[]>(
    () => channels.filter((ch) => ch.rightsStatus === 'REVIEW'),
    [channels]
  );

  // Public guide items exclude entries whose rightsHolder or licenceUrl is empty (hidden, not deleted)
  const publicGuideChannels = useMemo<BroadcastItem[]>(
    () => channels.filter(isVisibleInPublicGuide),
    [channels]
  );

  const [activeChannel, setActiveChannel] = useState<BroadcastItem>(() => {
    try {
      const savedId = localStorage.getItem('bengaltv_last_channel_v1');
      if (savedId) {
        const matched = baseChannels.find((c) => c.id === savedId);
        if (matched) return matched;
      }
    } catch {}
    return baseChannels[0] || PRELOADED_IPTV_CHANNELS[0];
  });

  const handleSelectChannel = useCallback((channel: BroadcastItem) => {
    setActiveChannel(channel);
    try {
      localStorage.setItem('bengaltv_last_channel_v1', channel.id);
    } catch {}
  }, []);

  // Support deep-link sharing (?watch=<broadcastId>) once without overriding later channel switches
  const consumedWatchIdRef = useRef<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const watchId = params.get('watch');
    if (!watchId || consumedWatchIdRef.current === watchId) return;
    const target = publicGuideChannels.find((c) => c.id === watchId);
    if (target) {
      consumedWatchIdRef.current = watchId;
      if (activeChannel.id !== target.id) {
        handleSelectChannel(target);
      }
      setActiveTab('tv');
    }
  }, [publicGuideChannels, activeChannel.id, handleSelectChannel]);

  // Keep active channel stream metadata synchronized and ensure hidden items aren't left active
  useEffect(() => {
    const fresh = publicGuideChannels.find((c) => c && c.id === activeChannel.id);
    if (!fresh) {
      if (publicGuideChannels.length > 0 && publicGuideChannels[0].id !== activeChannel.id) {
        setActiveChannel(publicGuideChannels[0]);
      }
      return;
    }
    if (
      fresh !== activeChannel &&
      (fresh.title !== activeChannel.title ||
        fresh.logoUrl !== activeChannel.logoUrl ||
        fresh.currentProgramTitle !== activeChannel.currentProgramTitle ||
        fresh.streamType !== activeChannel.streamType ||
        fresh.youtubeId !== activeChannel.youtubeId ||
        fresh.youtubeChannelId !== activeChannel.youtubeChannelId ||
        fresh.videoUrl !== activeChannel.videoUrl ||
        fresh.hlsUrl !== activeChannel.hlsUrl)
    ) {
      setActiveChannel(fresh);
    }
  }, [publicGuideChannels, activeChannel]);

  const [isEpgModalOpen, setIsEpgModalOpen] = useState<boolean>(false);
  const [isM3uModalOpen, setIsM3uModalOpen] = useState<boolean>(false);
  const [isCloudflareModalOpen, setIsCloudflareModalOpen] = useState<boolean>(false);
  const [miniPlayerDismissed, setMiniPlayerDismissed] = useState<boolean>(false);

  const [reminders, setReminders] = useState<ProgramReminder[]>(() => {
    try {
      const saved = localStorage.getItem('bengaltv_program_reminders_v1');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [activeReminderAlert, setActiveReminderAlert] = useState<ProgramReminder | null>(null);

  useEffect(() => {
    if (activeTab === 'tv') {
      setMiniPlayerDismissed(false);
    }
  }, [activeTab]);

  useEffect(() => {
    try {
      localStorage.setItem('bengaltv_program_reminders_v1', JSON.stringify(reminders));
    } catch {}
  }, [reminders]);

  const handleToggleReminder = useCallback((reminder: ProgramReminder) => {
    setReminders((prev) => {
      const exists = prev.some((r) => r.id === reminder.id);
      if (exists) {
        return prev.filter((r) => r.id !== reminder.id);
      }
      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default'
      ) {
        Notification.requestPermission().catch(() => {});
      }
      return [...prev, reminder];
    });
  }, []);

  useEffect(() => {
    if (reminders.length === 0) return;
    const checkDueReminders = () => {
      const now = Date.now();
      const due = reminders.find((r) => r.triggerAtMs <= now);
      if (!due) return;

      setActiveReminderAlert(due);
      setReminders((prev) => prev.filter((r) => r.id !== due.id));

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification(`Bengal TV · ${due.channelTitle}`, {
            body: `Starting now: ${due.programTitle} (${due.timeLabel})`,
          });
        } catch {}
      }
    };

    checkDueReminders();
    const timer = setInterval(checkDueReminders, 5000);
    return () => clearInterval(timer);
  }, [reminders]);

  const handleImportNewChannels = (
    newChannels: BroadcastItem[],
    replace: boolean = false
  ) => {
    if (replace) {
      setBaseChannels(newChannels);
      if (newChannels.length > 0) {
        setActiveChannel(newChannels[0]);
      }
      try {
        localStorage.setItem(
          STORAGE_KEY_CHANNELS,
          JSON.stringify(newChannels.slice(0, 600))
        );
      } catch {}
      return;
    }

    setBaseChannels((prev) => {
      const existingUrls = new Set(prev.map((c) => c?.videoUrl).filter(Boolean));
      const freshUnique = newChannels.filter(
        (c) => c && c.videoUrl && !existingUrls.has(c.videoUrl)
      );
      const updated = [...prev, ...freshUnique];
      try {
        localStorage.setItem(
          STORAGE_KEY_CHANNELS,
          JSON.stringify(updated.slice(0, 600))
        );
      } catch {}
      return updated;
    });
    if (newChannels.length > 0) {
      setActiveChannel(newChannels[0]);
    }
  };

  return (
    <div
      className={`min-h-screen flex flex-col font-sans overflow-x-hidden selection:bg-[#0066CC]/20 selection:text-[#3390EC] transition-colors duration-200 ${
        activeTab === 'tv'
          ? 'bg-[#000000] text-[#F5F5F7]'
          : 'bg-[#F5F5F7] text-[#1D1D1F]'
      }`}
    >
      {/* ============================================================== */}
      {/* 1. STRICT 3-ZONE APPLE EDITORIAL TOP BAR                       */}
      {/* ============================================================== */}
      <header
        className={`backdrop-blur-xl border-b sticky top-0 z-40 px-4 sm:px-8 h-[64px] flex items-center justify-between gap-6 transition-colors duration-200 ${
          activeTab === 'tv'
            ? 'bg-[#0A0A0C]/95 border-[#1F1F24] text-white'
            : 'bg-white/90 border-[#E5E5EA] text-[#1D1D1F]'
        }`}
      >
        {/* Zone 1: Official Bengal TV Emblem */}
        <button
          type="button"
          onClick={() => setActiveTab('tv')}
          aria-label="Bengal TV Home"
          title="Bengal TV"
          className="flex items-center justify-center cursor-pointer shrink-0 group"
        >
          <span
            className={`w-11 h-11 rounded-full overflow-hidden shrink-0 transition-transform duration-200 group-hover:scale-105 ${
              activeTab === 'tv'
                ? 'ring-1 ring-white/25 shadow-[0_2px_12px_rgba(0,0,0,0.6)]'
                : 'ring-1 ring-black/10 shadow-sm'
            }`}
          >
            <img
              src={BENGAL_TV_OFFICIAL_LOGO}
              alt="Bengal TV"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover scale-[1.04]"
            />
          </span>
        </button>

        {/* Zone 2: Concise Single-Line Desktop Navigation (5 items) */}
        <nav
          aria-label="Primary Broadcast Navigation"
          className="hidden lg:flex items-center gap-7 text-xs font-semibold whitespace-nowrap"
        >
          <button
            type="button"
            onClick={() => setActiveTab('tv')}
            className={`py-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'tv'
                ? 'text-[#3390EC] font-bold'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            Live Broadcast
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className={`py-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'studio'
                ? 'text-[#0066CC] font-bold'
                : activeTab === 'tv'
                ? 'text-[#8E8E93] hover:text-white'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            Upload & Studio
          </button>

          <button
            type="button"
            onClick={() => setIsEpgModalOpen(true)}
            className={`py-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'tv'
                ? 'text-[#8E8E93] hover:text-white'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            Program Guide
          </button>

          <button
            type="button"
            onClick={() => setIsM3uModalOpen(true)}
            className={`py-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'tv'
                ? 'text-[#8E8E93] hover:text-white'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            M3U Directory
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('charter')}
            className={`py-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'charter'
                ? 'text-[#0066CC] font-bold'
                : activeTab === 'tv'
                ? 'text-[#8E8E93] hover:text-white'
                : 'text-[#6E6E73] hover:text-[#1D1D1F]'
            }`}
          >
            Charter & Standards
          </button>

          {canAccessRightsLedger && (
            <button
              type="button"
              onClick={() => setActiveTab('rights-ledger')}
              className={`py-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'rights-ledger'
                  ? 'text-[#0066CC] font-bold'
                  : activeTab === 'tv'
                  ? 'text-[#8E8E93] hover:text-white'
                  : 'text-[#6E6E73] hover:text-[#1D1D1F]'
              }`}
            >
              Rights Ledger
            </button>
          )}
        </nav>

        {/* Zone 3: PWA Install, Custom Domain & Account Gateway */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton isDark={activeTab === 'tv'} />

          <button
            type="button"
            onClick={() => setIsCloudflareModalOpen(true)}
            className={`px-3.5 py-1.5 border font-semibold rounded-full text-xs flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 shadow-2xs ${
              activeTab === 'tv'
                ? 'bg-[#18181E] hover:bg-[#222228] border-[#2A2A32] text-white'
                : 'bg-[#F5F5F7] hover:bg-[#E5E5EA] border-[#E5E5EA] text-[#1D1D1F]'
            }`}
            title="Custom Domain Settings (bangletv.com)"
          >
            <Globe size={14} className="text-[#3390EC]" />
            <span className="font-mono text-xs">bangletv.com</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('studio')}
            className={`px-4 py-1.5 font-semibold rounded-full text-xs flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'tv'
                ? 'bg-[#0066CC] hover:bg-[#0077ED] text-white shadow-2xs'
                : 'bg-[#1D1D1F] hover:bg-[#333336] text-white'
            }`}
          >
            <UserCheck size={14} />
            <span>
              {currentUser
                ? contributorProfile?.displayName?.split(' ')[0] || 'Studio'
                : 'Sign In / Upload'}
            </span>
          </button>
        </div>
      </header>

      {/* ============================================================== */}
      {/* 2. MAIN WORKSPACE                                              */}
      {/* ============================================================== */}
      <main className="flex-1 flex flex-col">
        {activeTab === 'tv' && (
          <TvViewerConsole
            channels={publicGuideChannels}
            activeChannel={activeChannel}
            onSelectChannel={handleSelectChannel}
            onOpenEpgModal={() => setIsEpgModalOpen(true)}
            onOpenM3uModal={() => setIsM3uModalOpen(true)}
            onOpenUploadStudio={() => setActiveTab('studio')}
            onOpenGovernanceModal={() => setActiveTab('charter')}
          />
        )}

        {activeTab === 'studio' && (
          <Suspense fallback={<SectionLoadingFallback label="Loading Studio Workspace..." />}>
            <CommunityBroadcastStudio
              currentUser={currentUser}
              contributorProfile={contributorProfile}
              userRole={userRole}
              rightsOverrides={mergedRightsOverrides}
              pendingReviewItems={pendingReviewItems}
              onProfileUpdated={(p) => setContributorProfile(p)}
              publicBroadcasts={publicBroadcasts}
              communityBroadcasts={communityBroadcasts}
              onWatchBroadcast={(item) => {
                if (isVisibleInPublicGuide(item)) {
                  handleSelectChannel(item);
                  setActiveTab('tv');
                }
              }}
              onSubmitBroadcastRights={handleSubmitBroadcastRights}
              onApproveReviewItem={handleApproveReviewItem}
            />
          </Suspense>
        )}

        {activeTab === 'charter' && (
          <Suspense fallback={<SectionLoadingFallback label="Loading Charter & Standards..." />}>
            <ConstitutionViewer />
          </Suspense>
        )}

        {activeTab === 'rights-ledger' && (
          <Suspense fallback={<SectionLoadingFallback label="Loading Rights Ledger..." />}>
            <RightsLedger
              items={channels}
              userRole={userRole}
              auditLogs={mergedAuditLogs}
              onRedirectHome={redirectHome}
              onApproveReviewItem={handleApproveReviewItem}
              onUpdateRightsItem={handleUpdateRightsItem}
            />
          </Suspense>
        )}
      </main>

      {/* ============================================================== */}
      {/* 3. CLEAN MOBILE BOTTOM BAR                                     */}
      {/* ============================================================== */}
      <nav
        aria-label="Mobile Navigation"
        className={`lg:hidden backdrop-blur-xl border-t px-3 py-2 flex items-center justify-around sticky bottom-0 z-40 transition-colors ${
          activeTab === 'tv'
            ? 'bg-[#0A0A0C]/95 border-[#1F1F24]'
            : 'bg-white/95 border-[#E5E5EA]'
        }`}
      >
        <button
          type="button"
          onClick={() => setActiveTab('tv')}
          className={`flex flex-col items-center gap-1 py-1 px-2.5 rounded-lg text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
            activeTab === 'tv'
              ? 'text-[#3390EC]'
              : 'text-[#6E6E73]'
          }`}
        >
          <Tv size={18} />
          <span>Live TV</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('studio')}
          className={`flex flex-col items-center gap-1 py-1 px-2.5 rounded-lg text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
            activeTab === 'studio'
              ? 'text-[#0066CC]'
              : activeTab === 'tv'
              ? 'text-[#8E8E93]'
              : 'text-[#6E6E73]'
          }`}
        >
          <Upload size={18} />
          <span>Upload</span>
        </button>

        <button
          type="button"
          onClick={() => setIsEpgModalOpen(true)}
          className={`flex flex-col items-center gap-1 py-1 px-2.5 rounded-lg text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
            activeTab === 'tv' ? 'text-[#8E8E93]' : 'text-[#6E6E73]'
          }`}
        >
          <Layers size={18} />
          <span>Guide</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('charter')}
          className={`flex flex-col items-center gap-1 py-1 px-2.5 rounded-lg text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
            activeTab === 'charter'
              ? 'text-[#0066CC]'
              : activeTab === 'tv'
              ? 'text-[#8E8E93]'
              : 'text-[#6E6E73]'
          }`}
        >
          <Scale size={18} />
          <span>Charter</span>
        </button>

        {canAccessRightsLedger && (
          <button
            type="button"
            onClick={() => setActiveTab('rights-ledger')}
            className={`flex flex-col items-center gap-1 py-1 px-2.5 rounded-lg text-[10px] font-semibold cursor-pointer whitespace-nowrap ${
              activeTab === 'rights-ledger'
                ? 'text-[#0066CC]'
                : activeTab === 'tv'
                ? 'text-[#8E8E93]'
                : 'text-[#6E6E73]'
            }`}
          >
            <Cloud size={18} />
            <span>Rights</span>
          </button>
        )}
      </nav>

      {/* ============================================================== */}
      {/* 4. MODALS                                                      */}
      {/* ============================================================== */}
      {isEpgModalOpen && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <EpgGrid
            channels={publicGuideChannels}
            activeChannel={activeChannel}
            reminders={reminders}
            onToggleReminder={handleToggleReminder}
            onSelectChannel={(ch) => handleSelectChannel(ch)}
            onClose={() => setIsEpgModalOpen(false)}
          />
        </Suspense>
      )}

      {isM3uModalOpen && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <M3uXmltvManager
            onImportChannels={handleImportNewChannels}
            onClose={() => setIsM3uModalOpen(false)}
          />
        </Suspense>
      )}

      {isCloudflareModalOpen && (
        <Suspense fallback={<ModalLoadingFallback />}>
          <TurbiflyDomainHub onClose={() => setIsCloudflareModalOpen(false)} />
        </Suspense>
      )}

      {activeTab !== 'tv' && !miniPlayerDismissed && (
        <Suspense fallback={null}>
          <MiniFloatingPlayer
            channel={activeChannel}
            onExpand={() => setActiveTab('tv')}
            onClose={() => setMiniPlayerDismissed(true)}
          />
        </Suspense>
      )}

      {activeReminderAlert && (
        <div
          role="status"
          className="fixed top-20 right-4 z-50 w-80 max-w-[calc(100vw-2rem)] rounded-2xl bg-[#101C33]/95 backdrop-blur-xl border border-[#3390EC]/60 p-4 text-white shadow-[0_14px_40px_rgba(0,102,204,0.4)] space-y-3"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[#3898FF]">
              <BellRing size={15} className="animate-bounce" />
              <span>Program Reminder</span>
            </div>
            <button
              type="button"
              onClick={() => setActiveReminderAlert(null)}
              className="p-1 rounded-full hover:bg-white/10 text-[#8E8E93] hover:text-white cursor-pointer"
              aria-label="Dismiss reminder"
            >
              <X size={14} />
            </button>
          </div>
          <div>
            <div className="text-xs font-bold text-white">{activeReminderAlert.programTitle}</div>
            <div className="text-[11px] text-[#AEAEB2] mt-0.5">
              {activeReminderAlert.channelTitle} · {activeReminderAlert.timeLabel}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const target = publicGuideChannels.find(
                  (c) => c.id === activeReminderAlert.channelId
                );
                if (target) {
                  handleSelectChannel(target);
                }
                setActiveTab('tv');
                setActiveReminderAlert(null);
              }}
              className="flex-1 py-1.5 px-3 rounded-full bg-[#0066CC] hover:bg-[#0A84FF] text-xs font-semibold text-white cursor-pointer transition-colors"
            >
              Tune Now
            </button>
            <button
              type="button"
              onClick={() => setActiveReminderAlert(null)}
              className="py-1.5 px-3 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold text-[#E5E5EA] cursor-pointer transition-colors"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}

