import type { PublishedBroadcastDoc } from '../firebase';
import type {
  BroadcastItem,
  ContentCategory,
  LicenceType,
  RightsStatus,
} from '../types/broadcast';
import { BENGAL_TV_OFFICIAL_LOGO, EDITORIAL_THUMBNAILS } from '../data/iptvChannels';

export interface BroadcastRightsSubmission {
  id: string;
  title: string;
  category: ContentCategory;
  location: string;
  language: string;
  description: string;
  videoUrl: string;
  rightsHolder: string;
  requestedLicenceType: LicenceType;
  licenceUrl: string;
  territory: string;
  expiry: string;
  requiresReview: boolean;
  distributionScope: 'PUBLIC' | 'COMMUNITY_ONLY';
  authorName: string;
  communityId: string;
  communityName: string;
  complianceScore: number;
}

export interface BroadcastRightsOverride {
  rightsHolder?: string;
  licenceType?: LicenceType | '';
  licenceUrl?: string;
  territory?: string;
  expiry?: string;
  rightsStatus?: RightsStatus;
  requestedLicenceType?: LicenceType;
}

export function mapPublishedDocToBroadcastItem(
  docItem: PublishedBroadcastDoc,
  indexOffset: number = 0,
  rightsOverride?: BroadcastRightsOverride
): BroadcastItem {
  const isHls = docItem.videoUrl.includes('.m3u8');
  const ytMatch = docItem.videoUrl.match(
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=))([\w-]{11})/
  );
  const youtubeId = ytMatch ? ytMatch[1] : undefined;
  const isDoc =
    docItem.category === 'DOCUMENTARY' ||
    docItem.category === 'SCIENCE' ||
    docItem.category === 'EDUCATION';

  const isEditorApproved =
    rightsOverride?.rightsStatus === 'APPROVED' &&
    (rightsOverride.licenceType === 'OWNED' ||
      rightsOverride.licenceType === 'PARTNER' ||
      rightsOverride.licenceType === 'PUBLIC');
  const isDirectPublic =
    rightsOverride?.licenceType === 'PUBLIC' && rightsOverride?.rightsStatus !== 'REVIEW';

  const resolvedLicenceType: LicenceType | '' = isEditorApproved
    ? rightsOverride!.licenceType!
    : isDirectPublic
    ? 'PUBLIC'
    : '';
  const resolvedRightsStatus: RightsStatus =
    isEditorApproved || isDirectPublic ? 'APPROVED' : 'REVIEW';

  return {
    id: docItem.id,
    channelNumber: 800 + indexOffset,
    title: docItem.title,
    category: docItem.category,
    categoryLabel:
      docItem.distributionScope === 'COMMUNITY_ONLY'
        ? `${docItem.communityName} · Community Broadcast`
        : `${docItem.communityName} · Global Verified`,
    reporter: docItem.authorName,
    location: docItem.location,
    duration: 1800,
    videoUrl: docItem.videoUrl,
    hlsUrl: isHls ? docItem.videoUrl : undefined,
    youtubeId,
    streamType: youtubeId ? 'youtube' : isHls ? 'hls' : 'direct',
    sourceNetwork: docItem.communityName,
    thumbnailUrl: isDoc
      ? EDITORIAL_THUMBNAILS.humanitarianDoc
      : EDITORIAL_THUMBNAILS.bengaliNewsroom,
    logoUrl: BENGAL_TV_OFFICIAL_LOGO,
    regulatoryApproved: true,
    complianceScore: docItem.complianceScore,
    uploadedAt: 'Verified Citizen Broadcast',
    views: 1,
    isLive: docItem.category === 'LIVE_NEWS',
    description: `${docItem.description} — Reported by ${docItem.authorName} (${docItem.location}).`,
    openSourceLicense: 'Bengal TV Verified Contributor Charter',
    ownerCommunityId: docItem.communityId,
    communityName: docItem.communityName,
    distributionScope: docItem.distributionScope,
    classificationTaxonomy: {
      country: docItem.location,
      region: 'Citizen & Documentary Desk',
      language: docItem.language,
      ageClass: 'ALL',
      editorialClass: isDoc ? 'VERIFIED_INVESTIGATIVE' : 'COMMUNITY_DISPATCH',
    },
    rightsHolder:
      rightsOverride?.rightsHolder !== undefined
        ? rightsOverride.rightsHolder
        : docItem.authorName || docItem.communityName || '',
    licenceType: resolvedLicenceType,
    licenceUrl:
      rightsOverride?.licenceUrl !== undefined
        ? rightsOverride.licenceUrl
        : docItem.videoUrl || '',
    territory:
      rightsOverride?.territory ??
      (docItem.distributionScope === 'COMMUNITY_ONLY' ? docItem.location : 'Global'),
    expiry: rightsOverride?.expiry ?? '2028-12-31',
    rightsStatus: resolvedRightsStatus,
    requestedLicenceType: rightsOverride?.requestedLicenceType ?? 'PARTNER',
  };
}
