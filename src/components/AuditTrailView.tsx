import React, {useCallback, useEffect, useState} from 'react';
import {AlertCircle, Lock, RefreshCw, Search, X} from 'lucide-react';
import {
  api,
  ApiError,
  formatBytes,
  formatTimestamp,
  type AuditAction,
  type AuditEntry,
} from '../lib/api';

interface AuditTrailViewProps {
  documentFilterId: string | null;
  documentFilterName?: string | null;
  onClearDocumentFilter: () => void;
  refreshSignal: number;
}

const ACTION_FILTERS: Array<{value: string; label: string}> = [
  {value: 'all', label: 'All Events'},
  {value: 'upload', label: 'Upload'},
  {value: 'share', label: 'Share'},
  {value: 'revoke', label: 'Revoke'},
  {value: 'view', label: 'View'},
  {value: 'download', label: 'Download'},
  {value: 'login', label: 'Login'},
  {value: 'delete', label: 'Delete'},
];

function getActionStyle(action: AuditAction): {label: string; className: string} {
  switch (action) {
    case 'upload':
      return {label: 'Uploaded', className: 'text-[#10B981]'};
    case 'share':
      return {label: 'Share granted', className: 'text-[#10B981]'};
    case 'permission_change':
      return {label: 'Permission updated', className: 'text-[#F59E0B]'};
    case 'revoke':
      return {label: 'Access revoked', className: 'text-[#F59E0B]'};
    case 'view':
      return {label: 'Viewed', className: 'text-[#F9F8F6]'};
    case 'download':
      return {label: 'Downloaded', className: 'text-[#10B981]'};
    case 'delete':
      return {label: 'Deleted', className: 'text-[#F59E0B]'};
    case 'login':
      return {label: 'Sign in', className: 'text-[#D4E4FF]'};
    case 'signup':
      return {label: 'Account created', className: 'text-[#10B981]'};
    case 'logout':
      return {label: 'Sign out', className: 'text-[#D4E4FF]'};
  }
}

function summarizeDetails(entry: AuditEntry): string {
  const d = entry.details || {};
  if (entry.action === 'share' && entry.targetUserEmail) {
    return `Granted ${d.permission === 'view' ? 'Read / View' : String(d.permission ?? '')} to ${entry.targetUserEmail}`;
  }
  if (entry.action === 'revoke' && entry.targetUserEmail) {
    return `Revoked from ${entry.targetUserEmail}`;
  }
  if (entry.action === 'permission_change' && entry.targetUserEmail) {
    return `${entry.targetUserEmail}: ${String(d.previousPermission ?? '')} → ${String(d.permission ?? '')}`;
  }
  if (entry.action === 'view' || entry.action === 'download') {
    const parts: string[] = [];
    if (typeof d.actorLoginAt === 'string' && d.actorLoginAt) {
      parts.push(`Logged in: ${formatTimestamp(d.actorLoginAt)}`);
    }
    if (d.accessLevel) {
      parts.push(
        `Mode: ${d.accessLevel === 'view' ? 'Read / View' : String(d.accessLevel)}`,
      );
    }
    return parts.join(' · ') || 'Document accessed';
  }
  if (entry.action === 'upload') {
    if (typeof d.sizeBytes === 'number') {
      return `File size: ${formatBytes(d.sizeBytes)}`;
    }
    return 'File uploaded';
  }
  if (entry.action === 'login') {
    if (d.scopedForOwner && typeof d.accessedDocumentName === 'string') {
      const accessed =
        typeof d.accessedAt === 'string'
          ? ` at ${formatTimestamp(d.accessedAt)}`
          : '';
      return `Accessed ${d.accessedDocumentName}${accessed}`;
    }
    return d.roleId ? `User ID: ${String(d.roleId)}` : 'Signed in';
  }
  if (entry.action === 'signup') {
    return d.roleId ? `User ID: ${String(d.roleId)}` : 'Account registered';
  }
  if (entry.action === 'logout') {
    return d.roleId ? `User ID: ${String(d.roleId)}` : 'Signed out';
  }
  return '—';
}

export function AuditTrailView({
  documentFilterId,
  documentFilterName,
  onClearDocumentFilter,
  refreshSignal,
}: AuditTrailViewProps) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState('all');
  const [search, setSearch] = useState('');

  const loadAudit = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        if (documentFilterId) {
          const res = await api.getDocumentAuditLog(documentFilterId);
          let filtered = res.entries;
          if (actionFilter !== 'all') {
            filtered = filtered.filter((e) => e.action === actionFilter);
          }
          if (search.trim()) {
            const q = search.trim().toLowerCase();
            filtered = filtered.filter(
              (e) =>
                e.actorEmail.toLowerCase().includes(q) ||
                e.actorName.toLowerCase().includes(q) ||
                (e.targetUserEmail ?? '').toLowerCase().includes(q) ||
                e.action.toLowerCase().includes(q),
            );
          }
          setEntries(filtered);
        } else {
          const res = await api.getAuditLog({
            action: actionFilter,
            search: search.trim() || undefined,
            limit: 300,
          });
          setEntries(res.entries);
        }
      } catch (err) {
        if (!silent) {
          setError(
            err instanceof ApiError
              ? err.message
              : 'Unable to load audit trail.',
          );
        }
      } finally {
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [documentFilterId, actionFilter, search],
  );

  useEffect(() => {
    loadAudit(false);
  }, [loadAudit]);

  useEffect(() => {
    if (refreshSignal > 0) {
      loadAudit(true);
    }
  }, [refreshSignal, loadAudit]);

  return (
    <div className="space-y-6">
      {/* Append-Only Banner */}
      <div className="p-5 rounded-[12px] glass-card flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#10B981]">
              <Lock className="w-3.5 h-3.5" />
              <span>Append-only audit trail</span>
            </span>
            <span aria-hidden="true" className="text-white/40">
              ·
            </span>
            <span className="font-mono tabular-nums text-[#F9F8F6]">
              {entries.length} {entries.length === 1 ? 'entry' : 'entries'}
            </span>
          </div>
          <p className="text-[13px] text-[#D4E4FF]">
            Records cannot be edited or deleted. Another user&apos;s login is
            only shown to you once they view or download one of your shared
            files.
          </p>
        </div>

        <button
          type="button"
          onClick={() => loadAudit(false)}
          aria-label="Refresh audit trail"
          className="p-2 rounded-[6px] bg-white/[0.07] hover:bg-white/15 border border-white/20 text-[#D4E4FF] hover:text-[#F9F8F6] shrink-0 self-start sm:self-center cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
        </button>
      </div>

      {documentFilterId && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-[10px] glass-subcard border-[#10B981]/45 text-[14px]">
          <div className="flex items-center gap-2 text-[#F9F8F6] min-w-0">
            <span className="text-[#D4E4FF] shrink-0">Filtered to file:</span>
            <span className="font-medium text-[#10B981] truncate">
              {documentFilterName || documentFilterId}
            </span>
          </div>
          <button
            type="button"
            onClick={onClearDocumentFilter}
            className="inline-flex items-center gap-1 text-[#D4E4FF] hover:text-[#F9F8F6] shrink-0 cursor-pointer whitespace-nowrap"
          >
            <X className="w-4 h-4" />
            <span>Clear filter</span>
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 rounded-[8px] glass-subcard overflow-x-auto">
          {ACTION_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              onClick={() => setActionFilter(f.value)}
              className={`px-3 py-1.5 rounded-[4px] text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                actionFilter === f.value
                  ? 'bg-white/[0.12] text-[#F9F8F6]'
                  : 'text-[#D4E4FF] hover:text-[#F9F8F6]'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-[#D4E4FF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter user, filename, action…"
            className="w-full h-10 pl-9 pr-3 rounded-[8px] glass-subcard text-[14px] text-[#F9F8F6] placeholder:text-white/55 focus:border-[#10B981] focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 p-4 rounded-[10px] glass-subcard border-[#F59E0B]/60 text-[14px] text-[#F9F8F6]"
        >
          <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* Table (No Seq, No Hash) */}
      <div className="rounded-[12px] glass-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/20 text-[13px] font-medium text-[#D4E4FF] bg-white/[0.05]">
                <th className="py-3.5 pl-5 pr-3">Date &amp; Time</th>
                <th className="py-3.5 px-3">Action</th>
                <th className="py-3.5 px-3">Who</th>
                <th className="py-3.5 px-3">Document</th>
                <th className="py-3.5 pl-3 pr-5">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/15 text-[13px]">
              {loading ? (
                Array.from({length: 4}).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={5} className="py-4 px-5">
                      <div className="h-4 rounded bg-white/[0.07] animate-pulse" />
                    </td>
                  </tr>
                ))
              ) : entries.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-12 px-5 text-center text-[15px] text-[#D4E4FF]"
                  >
                    No audit entries match the current filter.
                  </td>
                </tr>
              ) : (
                entries.map((entry) => {
                  const style = getActionStyle(entry.action);
                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-white/[0.04] transition-colors"
                    >
                      <td className="py-3.5 pl-5 pr-3 font-mono tabular-nums text-[#D4E4FF] whitespace-nowrap">
                        {formatTimestamp(entry.timestamp)}
                      </td>
                      <td
                        className={`py-3.5 px-3 font-medium whitespace-nowrap ${style.className}`}
                      >
                        {style.label}
                      </td>
                      <td className="py-3.5 px-3">
                        <div className="text-[#F9F8F6] font-medium truncate max-w-[220px]">
                          {entry.actorName}
                        </div>
                        <div className="text-[12px] font-mono text-[#D4E4FF] truncate max-w-[220px]">
                          {entry.actorEmail}
                        </div>
                      </td>
                      <td className="py-3.5 px-3">
                        {entry.documentName ? (
                          <div className="text-[#F9F8F6] truncate max-w-[220px]">
                            {entry.documentName}
                          </div>
                        ) : (
                          <span className="text-[#D4E4FF]">Account event</span>
                        )}
                      </td>
                      <td className="py-3.5 pl-3 pr-5 text-[#D4E4FF]">
                        {summarizeDetails(entry)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
