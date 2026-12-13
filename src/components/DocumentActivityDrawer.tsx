import React, {useCallback, useEffect, useState} from 'react';
import {Activity, AlertCircle, Lock, RefreshCw, X} from 'lucide-react';
import {motion} from 'motion/react';
import {
  api,
  ApiError,
  formatBytes,
  formatTimestamp,
  type AuditAction,
  type AuditEntry,
  type VaultDocument,
} from '../lib/api';

interface DocumentActivityDrawerProps {
  document: VaultDocument | null;
  onClose: () => void;
  refreshSignal?: number;
}

function actionDisplay(action: AuditAction): {label: string; className: string} {
  switch (action) {
    case 'upload':
      return {label: 'File uploaded', className: 'text-[#10B981]'};
    case 'share':
      return {label: 'Access granted', className: 'text-[#10B981]'};
    case 'permission_change':
      return {label: 'Permission updated', className: 'text-[#F59E0B]'};
    case 'revoke':
      return {label: 'Access revoked', className: 'text-[#F59E0B]'};
    case 'view':
      return {label: 'Viewed', className: 'text-[#F9F8F6]'};
    case 'download':
      return {label: 'Downloaded', className: 'text-[#10B981]'};
    case 'login':
      return {label: 'User signed in', className: 'text-[#D4E4FF]'};
    case 'delete':
      return {label: 'Deleted', className: 'text-[#F59E0B]'};
    default:
      return {label: action, className: 'text-[#D4E4FF]'};
  }
}

export function DocumentActivityDrawer({
  document,
  onClose,
  refreshSignal = 0,
}: DocumentActivityDrawerProps) {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'access' | 'sharing'>('all');

  const loadActivity = useCallback(async (docId: string, silent = false) => {
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const res = await api.getDocumentAuditLog(docId);
      setEntries(res.entries);
    } catch (err) {
      if (!silent) {
        setError(
          err instanceof ApiError
            ? err.message
            : 'Unable to load file activity.',
        );
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!document) return;
    loadActivity(document.id, false);
  }, [document, loadActivity]);

  useEffect(() => {
    if (!document || refreshSignal === 0) return;
    loadActivity(document.id, true);
  }, [document, refreshSignal, loadActivity]);

  useEffect(() => {
    if (document) {
      setFilter('all');
    }
  }, [document?.id]);

  if (!document) return null;

  const filteredEntries = entries.filter((e) => {
    if (filter === 'access') {
      return e.action === 'view' || e.action === 'download' || e.action === 'login';
    }
    if (filter === 'sharing') {
      return (
        e.action === 'share' ||
        e.action === 'revoke' ||
        e.action === 'permission_change'
      );
    }
    return true;
  });

  const viewCount = entries.filter((e) => e.action === 'view').length;
  const downloadCount = entries.filter((e) => e.action === 'download').length;

  return (
    <motion.div
      initial={{opacity: 0}}
      animate={{opacity: 1}}
      exit={{opacity: 0}}
      transition={{duration: 0.25, ease: 'linear'}}
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="activity-drawer-title"
    >
      <div className="w-full max-w-xl glass-card-strong border-l border-white/25 h-full flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-white/20 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Activity className="w-5 h-5 text-[#10B981] shrink-0" />
              <h2
                id="activity-drawer-title"
                className="text-[20px] font-semibold text-[#F9F8F6] truncate"
              >
                File Activity · {document.originalName}
              </h2>
            </div>
            <p className="mt-1 text-[13px] font-mono tabular-nums text-[#D4E4FF]">
              {formatBytes(document.sizeBytes)} · {entries.length} events ·{' '}
              {viewCount} views · {downloadCount} downloads
            </p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => loadActivity(document.id)}
              aria-label="Refresh file activity"
              className="p-2 rounded-[6px] text-[#D4E4FF] hover:text-[#F9F8F6] hover:bg-white/15 cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close activity panel"
              className="p-2 rounded-[6px] text-[#D4E4FF] hover:text-[#F9F8F6] hover:bg-white/15 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-6 py-3 border-b border-white/20 bg-white/[0.05] flex items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 rounded-[6px] bg-white/[0.07] border border-white/20">
            {(
              [
                {id: 'all', label: 'All Events'},
                {id: 'access', label: 'Access & Logins'},
                {id: 'sharing', label: 'Shares & Revokes'},
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1 rounded-[4px] text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  filter === tab.id
                    ? 'bg-white/15 text-[#F9F8F6]'
                    : 'text-[#D4E4FF] hover:text-[#F9F8F6]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <span className="inline-flex items-center gap-1 text-[12px] text-[#10B981] whitespace-nowrap">
            <Lock className="w-3.5 h-3.5" />
            <span>Append-only</span>
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-[6px] bg-white/[0.07] border border-[#F59E0B]/60 text-[14px] text-[#F9F8F6]"
            >
              <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-20 rounded-[8px] bg-white/[0.07] animate-pulse"
                />
              ))}
            </div>
          ) : filteredEntries.length === 0 ? (
            <p className="py-10 text-center text-[14px] text-[#D4E4FF] rounded-[8px] bg-white/[0.07] border border-white/20">
              No events match this filter yet.
            </p>
          ) : (
            <div className="space-y-3">
              {filteredEntries.map((entry) => {
                const badge = actionDisplay(entry.action);
                const perm = entry.details?.permission
                  ? String(entry.details.permission)
                  : entry.details?.accessLevel
                    ? String(entry.details.accessLevel)
                    : null;
                const loginAt =
                  typeof entry.details?.actorLoginAt === 'string'
                    ? entry.details.actorLoginAt
                    : null;
                return (
                  <div
                    key={entry.id}
                    className="rounded-[10px] glass-subcard p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[14px] font-semibold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="font-mono tabular-nums text-[12px] text-[#D4E4FF]">
                        {formatTimestamp(entry.timestamp)}
                      </span>
                    </div>

                    <div className="text-[14px] text-[#F9F8F6]">
                      <span className="font-medium">{entry.actorName}</span>{' '}
                      <span className="font-mono text-[13px] text-[#D4E4FF]">
                        {entry.actorEmail}
                      </span>
                    </div>

                    {loginAt && (
                      <div className="text-[13px] text-[#D4E4FF] font-mono tabular-nums">
                        User login time:{' '}
                        <span className="text-[#10B981]">
                          {formatTimestamp(loginAt)}
                        </span>
                      </div>
                    )}

                    {(entry.targetUserEmail || perm) && (
                      <div className="text-[13px] text-[#D4E4FF] flex flex-wrap items-center gap-x-2">
                        {entry.targetUserEmail && (
                          <span>Target: {entry.targetUserEmail}</span>
                        )}
                        {entry.targetUserEmail && perm && (
                          <span aria-hidden="true">·</span>
                        )}
                        {perm && (
                          <span>
                            Mode:{' '}
                            <span className="text-[#F9F8F6] font-medium">
                              {perm === 'view' ? 'Read / View' : perm}
                            </span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
