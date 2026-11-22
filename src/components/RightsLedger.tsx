import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  FileCheck2,
  ExternalLink,
  Search,
  Download,
  Edit3,
  History,
  X,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import {
  BroadcastItem,
  getExpiryStatus,
  isBlockedLicenceUrl,
  isVisibleInPublicGuide,
  LicenceType,
  RightsAuditLogEntry,
  RightsStatus,
  UserRole,
} from '../types/broadcast';

export interface RightsLedgerUpdatePayload {
  rightsHolder: string;
  licenceType: LicenceType | '';
  licenceUrl: string;
  territory: string;
  expiry: string;
  rightsStatus: RightsStatus;
  note: string;
}

interface RightsLedgerProps {
  items: BroadcastItem[];
  userRole: UserRole;
  auditLogs?: RightsAuditLogEntry[];
  onRedirectHome: () => void;
  onApproveReviewItem?: (itemId: string, approvedLicenceType: LicenceType) => void;
  onUpdateRightsItem?: (item: BroadcastItem, update: RightsLedgerUpdatePayload) => void;
}

type LedgerFilter = 'ALL' | 'PUBLIC' | 'HIDDEN' | 'REVIEW' | 'EXPIRING';

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const formulaSafe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

function addYearsToExpiry(currentExpiry: string, years: number): string {
  const baseDate = /^\d{4}-\d{2}-\d{2}$/.test(currentExpiry.trim())
    ? new Date(`${currentExpiry.trim()}T00:00:00`)
    : new Date();
  const safeBase = Number.isNaN(baseDate.getTime()) ? new Date() : baseDate;
  const today = new Date();
  const anchor = safeBase.getTime() < today.getTime() ? today : safeBase;
  const renewed = new Date(anchor);
  renewed.setFullYear(renewed.getFullYear() + years);
  return renewed.toISOString().slice(0, 10);
}

function isSafeHttpHref(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export default function RightsLedger({
  items,
  userRole,
  auditLogs = [],
  onRedirectHome,
  onApproveReviewItem,
  onUpdateRightsItem,
}: RightsLedgerProps) {
  const isAuthorized = userRole === 'admin' || userRole === 'editor';

  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<LedgerFilter>('ALL');
  const [showAuditHistory, setShowAuditHistory] = useState(false);

  // Inline Edit / Renewal modal state
  const [editingItem, setEditingItem] = useState<BroadcastItem | null>(null);
  const [editRightsHolder, setEditRightsHolder] = useState('');
  const [editLicenceType, setEditLicenceType] = useState<LicenceType | ''>('PARTNER');
  const [editLicenceUrl, setEditLicenceUrl] = useState('');
  const [editTerritory, setEditTerritory] = useState('Global');
  const [editExpiry, setEditExpiry] = useState('');
  const [editRightsStatus, setEditRightsStatus] = useState<RightsStatus>('APPROVED');
  const [editNote, setEditNote] = useState('');
  const [editError, setEditError] = useState('');

  useEffect(() => {
    if (!isAuthorized) {
      onRedirectHome();
    }
  }, [isAuthorized, onRedirectHome]);

  const summary = useMemo(() => {
    let visibleCount = 0;
    let reviewCount = 0;
    let expiringWarningCount = 0;

    for (const item of items) {
      if (isVisibleInPublicGuide(item)) visibleCount += 1;
      if (item.rightsStatus === 'REVIEW') reviewCount += 1;
      const exp = getExpiryStatus(item.expiry);
      if (exp.isRedWarning || exp.isEmptyOrInvalid) expiringWarningCount += 1;
    }

    return {
      total: items.length,
      visibleCount,
      hiddenCount: items.length - visibleCount,
      reviewCount,
      expiringWarningCount,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const visible = isVisibleInPublicGuide(item);
      const exp = getExpiryStatus(item.expiry);

      if (activeFilter === 'PUBLIC' && !visible) return false;
      if (activeFilter === 'HIDDEN' && visible) return false;
      if (activeFilter === 'REVIEW' && item.rightsStatus !== 'REVIEW') return false;
      if (activeFilter === 'EXPIRING' && !exp.isRedWarning && !exp.isEmptyOrInvalid) {
        return false;
      }

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q) ||
        (item.rightsHolder || '').toLowerCase().includes(q) ||
        (item.territory || '').toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, activeFilter]);

  if (!isAuthorized) {
    return null;
  }

  const openEditor = (item: BroadcastItem) => {
    setEditingItem(item);
    setEditRightsHolder(item.rightsHolder || '');
    setEditLicenceType(
      item.licenceType || item.requestedLicenceType || 'PARTNER'
    );
    setEditLicenceUrl(item.licenceUrl || '');
    setEditTerritory(item.territory || 'Global');
    setEditExpiry(item.expiry || '');
    setEditRightsStatus(item.rightsStatus || 'APPROVED');
    setEditNote('');
    setEditError('');
  };

  const handleSaveEdit = (e: FormEvent) => {
    e.preventDefault();
    if (!editingItem || !onUpdateRightsItem) return;

    const cleanHolder = editRightsHolder.trim();
    const cleanUrl = editLicenceUrl.trim();
    const cleanTerritory = editTerritory.trim() || 'Global';
    const cleanExpiry = editExpiry.trim();

    if (editRightsStatus === 'APPROVED') {
      if (!cleanHolder) {
        setEditError('Rights holder cannot be empty when status is APPROVED.');
        return;
      }
      if (!editLicenceType) {
        setEditError('Select OWNED, PARTNER, or PUBLIC before approving.');
        return;
      }
      if (!cleanUrl || isBlockedLicenceUrl(cleanUrl)) {
        setEditError(
          'Licence URL must be a valid HTTPS URL (not example.com, test, or placeholder) for Public Guide visibility.'
        );
        return;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanExpiry)) {
        setEditError('Expiry date must use YYYY-MM-DD format.');
        return;
      }
    }

    onUpdateRightsItem(editingItem, {
      rightsHolder: cleanHolder,
      licenceType: editLicenceType,
      licenceUrl: cleanUrl,
      territory: cleanTerritory,
      expiry: cleanExpiry,
      rightsStatus: editRightsStatus,
      note: editNote.trim() || 'Updated via Rights Ledger Editor',
    });
    setEditingItem(null);
  };

  const handleExportCsv = () => {
    const headers = [
      'Channel',
      'ID',
      'Title',
      'Rights Holder',
      'Licence Type',
      'Rights Status',
      'Licence URL',
      'Territory',
      'Expiry',
      'Public Guide Status',
    ];
    const rows = filteredItems.map((item) => [
      item.channelNumber || '',
      item.id,
      item.title,
      item.rightsHolder || '',
      item.licenceType || '',
      item.rightsStatus || 'APPROVED',
      item.licenceUrl || '',
      item.territory || '',
      item.expiry || '',
      isVisibleInPublicGuide(item) ? 'Visible' : 'Hidden',
    ]);
    const csvContent = [headers, ...rows]
      .map((cols) => cols.map(escapeCsvCell).join(','))
      .join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bengaltv-rights-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const payload = filteredItems.map((item) => ({
      id: item.id,
      channelNumber: item.channelNumber ?? null,
      title: item.title,
      rightsHolder: item.rightsHolder,
      licenceType: item.licenceType,
      rightsStatus: item.rightsStatus ?? 'APPROVED',
      licenceUrl: item.licenceUrl,
      territory: item.territory,
      expiry: item.expiry,
      visibleInPublicGuide: isVisibleInPublicGuide(item),
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bengaltv-rights-ledger-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-7xl w-full mx-auto px-4 sm:px-8 py-8 space-y-6 text-[#1D1D1F]">
      {/* Page Header */}
      <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 sm:p-7 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#0066CC]/10 border border-[#0066CC]/20 flex items-center justify-center text-[#0066CC] shrink-0">
            <FileCheck2 size={22} />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#1D1D1F] tracking-tight">
              Rights Ledger
            </h1>
            <p className="text-xs text-[#6E6E73] mt-1 leading-relaxed">
              Administrative inventory of broadcast rights, licence types (OWNED, PARTNER, PUBLIC), territories, and expiry dates. Items missing a rights holder, valid HTTPS licence URL, or valid future expiry are hidden from the public guide without deletion.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0 text-xs font-mono tabular-nums">
          <div className="px-3.5 py-2 rounded-xl bg-[#F5F5F7] border border-[#E5E5EA]">
            <div className="text-[10px] uppercase tracking-wider text-[#86868B]">Total Items</div>
            <div className="text-sm font-bold text-[#1D1D1F]">{summary.total}</div>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-[#F0FDF4] border border-[#BBF7D0]">
            <div className="text-[10px] uppercase tracking-wider text-[#1F7A3F]">Public Guide</div>
            <div className="text-sm font-bold text-[#1F7A3F]">{summary.visibleCount}</div>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-[#FFF5F5] border border-[#FECACA]">
            <div className="text-[10px] uppercase tracking-wider text-[#D70015]">Hidden</div>
            <div className="text-sm font-bold text-[#D70015]">{summary.hiddenCount}</div>
          </div>
        </div>
      </div>

      {/* Expiry / Review Alert Strip */}
      {(summary.expiringWarningCount > 0 || summary.reviewCount > 0) && (
        <div className="bg-[#FFF8EB] border border-[#FDE68A] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#92400E]">
          <div className="flex items-center gap-2 font-medium">
            <AlertTriangle size={15} className="text-[#D97706] shrink-0" />
            <span>
              {summary.expiringWarningCount > 0
                ? `${summary.expiringWarningCount} item(s) expired, missing expiry, or expiring within 30 days.`
                : ''}
              {summary.expiringWarningCount > 0 && summary.reviewCount > 0 ? ' · ' : ''}
              {summary.reviewCount > 0
                ? `${summary.reviewCount} submission(s) awaiting editor review.`
                : ''}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {summary.reviewCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveFilter('REVIEW')}
                className="px-2.5 py-1 rounded-lg bg-white border border-[#FCD34D] font-semibold text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer"
              >
                Show In Review
              </button>
            )}
            {summary.expiringWarningCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveFilter('EXPIRING')}
                className="px-2.5 py-1 rounded-lg bg-white border border-[#FCD34D] font-semibold text-[#D70015] hover:bg-[#FEF3C7] cursor-pointer"
              >
                Show Expiry Alerts
              </button>
            )}
          </div>
        </div>
      )}

      {/* Search, Filter & Compliance Export Toolbar */}
      <div className="bg-white border border-[#E5E5EA] rounded-2xl p-4 shadow-2xs flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'ALL', label: `All (${summary.total})` },
              { id: 'PUBLIC', label: `Public (${summary.visibleCount})` },
              { id: 'HIDDEN', label: `Hidden (${summary.hiddenCount})` },
              { id: 'REVIEW', label: `In Review (${summary.reviewCount})` },
              { id: 'EXPIRING', label: `Expiry Alerts (${summary.expiringWarningCount})` },
            ] as Array<{ id: LedgerFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveFilter(tab.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                activeFilter === tab.id
                  ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                  : 'bg-[#F5F5F7] text-[#6E6E73] border-[#E5E5EA] hover:text-[#1D1D1F]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-initial">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-[#86868B] pointer-events-none"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, holder, territory..."
              className="w-full sm:w-56 pl-8 pr-3 py-1.5 rounded-lg border border-[#E5E5EA] bg-[#F9F9FB] text-xs text-[#1D1D1F] focus:outline-none focus:border-[#0066CC]"
            />
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            className="px-3 py-1.5 rounded-lg border border-[#E5E5EA] bg-white hover:bg-[#F5F5F7] text-xs font-semibold text-[#1D1D1F] flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={13} />
            <span>CSV</span>
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="px-3 py-1.5 rounded-lg border border-[#E5E5EA] bg-white hover:bg-[#F5F5F7] text-xs font-semibold text-[#1D1D1F] flex items-center gap-1.5 cursor-pointer"
          >
            <Download size={13} />
            <span>JSON</span>
          </button>

          <button
            type="button"
            onClick={() => setShowAuditHistory((prev) => !prev)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
              showAuditHistory
                ? 'bg-[#0066CC] text-white border-[#0066CC]'
                : 'bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] border-[#E5E5EA]'
            }`}
          >
            <History size={13} />
            <span>Audit Trail ({auditLogs.length})</span>
          </button>
        </div>
      </div>

      {/* Immutable Rights Audit History Drawer */}
      {showAuditHistory && (
        <div className="bg-white border border-[#E5E5EA] rounded-2xl overflow-hidden shadow-2xs">
          <div className="px-5 py-3.5 bg-[#F5F5F7] border-b border-[#E5E5EA] flex items-center justify-between">
            <div className="text-xs font-bold text-[#1D1D1F]">
              Immutable Rights Audit Trail
            </div>
            <button
              type="button"
              onClick={() => setShowAuditHistory(false)}
              className="text-xs font-semibold text-[#6E6E73] hover:text-[#1D1D1F] cursor-pointer"
            >
              Close
            </button>
          </div>
          {auditLogs.length === 0 ? (
            <div className="p-6 text-xs text-center text-[#6E6E73]">
              No approval or renewal audit events recorded yet in this session.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-64">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-[#F9F9FB] border-b border-[#E5E5EA] text-[#6E6E73]">
                  <tr>
                    <th className="py-2.5 px-4">Timestamp</th>
                    <th className="py-2.5 px-4">Action</th>
                    <th className="py-2.5 px-4">Broadcast Item</th>
                    <th className="py-2.5 px-4">Licence / Expiry</th>
                    <th className="py-2.5 px-4">Actor</th>
                    <th className="py-2.5 px-4">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5EA]">
                  {auditLogs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-[#F9F9FB]">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-[#6E6E73] whitespace-nowrap">
                        {entry.createdAtIso.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] text-[#1F7A3F] font-mono text-[11px] font-semibold">
                          {entry.action}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-medium text-[#1D1D1F] max-w-[200px] truncate">
                        {entry.itemTitle}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-[11px] whitespace-nowrap">
                        {entry.licenceType || '—'} · {entry.expiry || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-[#6E6E73] whitespace-nowrap">
                        {entry.actorEmail || entry.actorUid} ({entry.actorRole})
                      </td>
                      <td className="py-2.5 px-4 text-[#6E6E73] max-w-[220px] truncate">
                        {entry.note}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Ledger Table */}
      <div className="bg-white border border-[#E5E5EA] rounded-2xl overflow-hidden shadow-2xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-[#6E6E73] font-semibold">
              <tr>
                <th className="py-3 px-4 whitespace-nowrap">CH</th>
                <th className="py-3 px-4">Broadcast Item</th>
                <th className="py-3 px-4">Rights Holder</th>
                <th className="py-3 px-4 whitespace-nowrap">Licence</th>
                <th className="py-3 px-4">Licence URL</th>
                <th className="py-3 px-4">Territory</th>
                <th className="py-3 px-4 whitespace-nowrap">Expiry</th>
                <th className="py-3 px-4 whitespace-nowrap">Public Guide</th>
                <th className="py-3 px-4 text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5EA]">
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-10 px-4 text-center text-[#6E6E73]">
                    No broadcast items match your filter.
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const isVisible = isVisibleInPublicGuide(item);
                  const hasRightsHolder = Boolean(item.rightsHolder?.trim());
                  const hasLicenceUrl = Boolean(item.licenceUrl?.trim());
                  const safeHref = isSafeHttpHref(item.licenceUrl);
                  const expiryStatus = getExpiryStatus(item.expiry);
                  const isInReview = item.rightsStatus === 'REVIEW';

                  return (
                    <tr
                      key={item.id}
                      className={isVisible ? 'hover:bg-[#F9F9FB]' : 'bg-[#FFF5F5]/40 hover:bg-[#FFF5F5]/70'}
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-[#86868B] whitespace-nowrap">
                        {item.channelNumber || '—'}
                      </td>
                      <td className="py-3 px-4 font-semibold text-[#1D1D1F] max-w-[240px]">
                        <div className="truncate" title={item.title}>
                          {item.title}
                        </div>
                        <div className="text-[10px] font-mono text-[#86868B] truncate">
                          {item.id}
                        </div>
                      </td>
                      <td className="py-3 px-4 max-w-[180px]">
                        {hasRightsHolder ? (
                          <span className="text-[#1D1D1F]">{item.rightsHolder}</span>
                        ) : (
                          <span className="text-[#D70015] font-semibold">Empty</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {isInReview ? (
                            <>
                              <span className="px-2 py-0.5 rounded-md bg-[#FFF8EB] border border-[#FDE68A] font-mono font-semibold text-[11px] text-[#B45309]">
                                REVIEW{item.requestedLicenceType ? ` (${item.requestedLicenceType})` : ''}
                              </span>
                              {onApproveReviewItem && item.requestedLicenceType && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onApproveReviewItem(item.id, item.requestedLicenceType!)
                                  }
                                  className="px-2 py-0.5 rounded-md bg-[#0066CC] hover:bg-[#0055B3] text-white font-semibold text-[11px] cursor-pointer transition-colors"
                                >
                                  Approve
                                </button>
                              )}
                            </>
                          ) : item.licenceType ? (
                            <span className="px-2 py-0.5 rounded-md bg-[#F5F5F7] border border-[#E5E5EA] font-mono font-semibold text-[11px] text-[#1D1D1F]">
                              {item.licenceType}
                            </span>
                          ) : (
                            <span className="text-[#D70015] font-semibold">Empty</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 max-w-[200px]">
                        {hasLicenceUrl ? (
                          safeHref ? (
                            <a
                              href={item.licenceUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#0066CC] hover:underline font-mono text-[11px] max-w-full"
                              title={item.licenceUrl}
                            >
                              <span className="truncate">{item.licenceUrl}</span>
                              <ExternalLink size={11} className="shrink-0" />
                            </a>
                          ) : (
                            <span className="font-mono text-[11px] text-[#D70015] break-all">
                              {item.licenceUrl}
                            </span>
                          )
                        ) : (
                          <span className="text-[#D70015] font-semibold">Empty</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[#6E6E73] whitespace-nowrap">
                        {item.territory || '—'}
                      </td>
                      <td
                        className={`py-3 px-4 font-mono tabular-nums whitespace-nowrap ${
                          expiryStatus.isRedWarning || expiryStatus.isEmptyOrInvalid
                            ? 'text-[#D70015] font-semibold'
                            : 'text-[#1D1D1F]'
                        }`}
                        title={
                          expiryStatus.isExpired
                            ? 'Licence expired'
                            : expiryStatus.isWithin30Days
                            ? 'Licence expires within 30 days'
                            : undefined
                        }
                      >
                        {item.expiry ? (
                          <span>
                            {item.expiry}
                            {expiryStatus.isExpired
                              ? ' (Expired)'
                              : expiryStatus.isWithin30Days
                              ? ' (≤30d)'
                              : ''}
                          </span>
                        ) : (
                          <span className="text-[#D70015] font-semibold">Empty</span>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {isVisible ? (
                          <span className="px-2.5 py-0.5 rounded-md bg-[#F0FDF4] border border-[#BBF7D0] text-[#1F7A3F] font-semibold text-[11px]">
                            Visible
                          </span>
                        ) : (
                          <span className="px-2.5 py-0.5 rounded-md bg-[#FFF5F5] border border-[#FECACA] text-[#D70015] font-semibold text-[11px]">
                            Hidden
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {onUpdateRightsItem && (
                          <button
                            type="button"
                            onClick={() => openEditor(item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F5F5F7] hover:bg-[#E5E5EA] border border-[#E5E5EA] text-[#1D1D1F] font-semibold text-[11px] cursor-pointer"
                          >
                            <Edit3 size={11} />
                            <span>Edit / Renew</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inline Edit / Renewal Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-black/45 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border border-[#E5E5EA] rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-[#1D1D1F]">
                  Edit & Renew Broadcast Rights
                </h2>
                <p className="text-xs text-[#6E6E73] mt-0.5 truncate max-w-sm">
                  {editingItem.title} ({editingItem.id})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="p-1.5 rounded-lg text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {editError && (
              <div className="p-3 rounded-xl bg-[#FFF5F5] border border-[#FECACA] text-xs text-[#D70015] font-medium">
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-[#1D1D1F] mb-1">
                  Rights Holder
                </label>
                <input
                  type="text"
                  value={editRightsHolder}
                  onChange={(e) => setEditRightsHolder(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] focus:outline-none focus:border-[#0066CC]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#1D1D1F] mb-1">
                    Licence Type
                  </label>
                  <select
                    value={editLicenceType}
                    onChange={(e) => setEditLicenceType(e.target.value as LicenceType | '')}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] focus:outline-none focus:border-[#0066CC]"
                  >
                    <option value="">Empty (Hidden)</option>
                    <option value="OWNED">OWNED</option>
                    <option value="PARTNER">PARTNER</option>
                    <option value="PUBLIC">PUBLIC</option>
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-[#1D1D1F] mb-1">
                    Rights Status
                  </label>
                  <select
                    value={editRightsStatus}
                    onChange={(e) => setEditRightsStatus(e.target.value as RightsStatus)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] focus:outline-none focus:border-[#0066CC]"
                  >
                    <option value="APPROVED">APPROVED</option>
                    <option value="REVIEW">REVIEW (Hidden)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#1D1D1F] mb-1">
                  Licence Verification URL (HTTPS)
                </label>
                <input
                  type="url"
                  value={editLicenceUrl}
                  onChange={(e) => setEditLicenceUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] font-mono focus:outline-none focus:border-[#0066CC]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-[#1D1D1F] mb-1">
                    Territory
                  </label>
                  <input
                    type="text"
                    value={editTerritory}
                    onChange={(e) => setEditTerritory(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] focus:outline-none focus:border-[#0066CC]"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-semibold text-[#1D1D1F]">
                      Expiry (YYYY-MM-DD)
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setEditExpiry((prev) => addYearsToExpiry(prev, 1))}
                        className="px-1.5 py-0.5 rounded bg-[#F5F5F7] hover:bg-[#E5E5EA] text-[10px] font-semibold text-[#0066CC] cursor-pointer"
                      >
                        +1Y
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditExpiry((prev) => addYearsToExpiry(prev, 2))}
                        className="px-1.5 py-0.5 rounded bg-[#F5F5F7] hover:bg-[#E5E5EA] text-[10px] font-semibold text-[#0066CC] cursor-pointer"
                      >
                        +2Y
                      </button>
                    </div>
                  </div>
                  <input
                    type="date"
                    value={/^\d{4}-\d{2}-\d{2}$/.test(editExpiry) ? editExpiry : ''}
                    onChange={(e) => setEditExpiry(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] font-mono focus:outline-none focus:border-[#0066CC]"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-[#1D1D1F] mb-1">
                  Audit Note (Optional)
                </label>
                <input
                  type="text"
                  value={editNote}
                  onChange={(e) => setEditNote(e.target.value)}
                  placeholder="e.g. Renewed annual syndication licence"
                  className="w-full px-3 py-2 rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] focus:outline-none focus:border-[#0066CC]"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="px-4 py-2 rounded-xl border border-[#E5E5EA] bg-white hover:bg-[#F5F5F7] font-semibold text-[#1D1D1F] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#0066CC] hover:bg-[#0055B3] text-white font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <CheckCircle2 size={14} />
                  <span>Save Changes</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
