import React, {useCallback, useEffect, useState} from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  Copy,
  Download,
  Eye,
  Link2,
  ShieldOff,
  UserPlus,
  X,
} from 'lucide-react';
import {motion} from 'motion/react';
import {
  api,
  ApiError,
  formatBytes,
  formatTimestamp,
  type DocumentShare,
  type SharePermission,
  type UserSummary,
  type VaultDocument,
} from '../lib/api';

interface ShareDrawerProps {
  document: VaultDocument | null;
  onClose: () => void;
  onSharesChanged: () => void;
  onOpenActivity: (doc: VaultDocument) => void;
}

export function ShareDrawer({
  document,
  onClose,
  onSharesChanged,
  onOpenActivity,
}: ShareDrawerProps) {
  const [shares, setShares] = useState<DocumentShare[]>([]);
  const [users, setUsers] = useState<UserSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedUserId, setSelectedUserId] = useState('');
  const [permission, setPermission] = useState<SharePermission>('view');
  const [submitting, setSubmitting] = useState(false);
  const [busyShareId, setBusyShareId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadData = useCallback(async (docId: string) => {
    setLoading(true);
    setError(null);
    try {
      const [shareRes, userRes] = await Promise.all([
        api.listShares(docId),
        api.listUsers(),
      ]);
      setShares(shareRes.shares);
      setUsers(userRes.users);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to load access permissions.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!document) return;
    setSelectedUserId('');
    setPermission('view');
    setFeedback(null);
    setError(null);
    loadData(document.id);
  }, [document, loadData]);

  if (!document) return null;

  const activeShares = shares.filter((s) => s.active);
  const revokedShares = shares.filter((s) => !s.active);
  const activeRecipientIds = new Set(activeShares.map((s) => s.recipientUserId));
  const availableUsers = users.filter((u) => !activeRecipientIds.has(u.id));

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(
        () => setCopiedKey((curr) => (curr === key ? null : curr)),
        1800,
      );
    } catch {
      // ignore
    }
  }

  async function handleGrant(e: React.FormEvent) {
    e.preventDefault();
    if (!document || !selectedUserId) return;
    setError(null);
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await api.grantShare(document.id, selectedUserId, permission);
      setSelectedUserId('');
      setFeedback(
        `Granted ${permission === 'download' ? 'Download' : 'Read / View'} access to ${res.share.recipientRoleId} (${res.share.recipientEmail}).`,
      );
      await loadData(document.id);
      onSharesChanged();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to grant access.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleChangePermission(
    share: DocumentShare,
    nextPermission: SharePermission,
  ) {
    if (!document || share.permission === nextPermission) return;
    setBusyShareId(share.id);
    setError(null);
    setFeedback(null);
    try {
      await api.updateSharePermission(document.id, share.id, nextPermission);
      setFeedback(
        `Updated ${share.recipientRoleId} to ${nextPermission === 'download' ? 'Download' : 'Read / View'}.`,
      );
      await loadData(document.id);
      onSharesChanged();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Unable to update permission.',
      );
    } finally {
      setBusyShareId(null);
    }
  }

  async function handleRevoke(share: DocumentShare) {
    if (!document) return;
    setBusyShareId(share.id);
    setError(null);
    setFeedback(null);
    try {
      await api.revokeShare(document.id, share.id);
      setFeedback(
        `Revoked ${share.recipientRoleId} immediately. All IDs and share links are now refused on the server.`,
      );
      await loadData(document.id);
      onSharesChanged();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to revoke access.',
      );
    } finally {
      setBusyShareId(null);
    }
  }

  return (
    <motion.div
      initial={{opacity: 0}}
      animate={{opacity: 1}}
      exit={{opacity: 0}}
      transition={{duration: 0.25, ease: 'linear'}}
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-drawer-title"
    >
      <div className="w-full max-w-xl glass-card-strong border-l border-white/25 h-full flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-white/20 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="share-drawer-title"
              className="text-[20px] font-semibold text-[#F9F8F6] truncate"
            >
              Share Access · {document.originalName}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-[#D4E4FF] font-mono tabular-nums">
              <span>{formatBytes(document.sizeBytes)}</span>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => copyText('doc-id', document.id)}
                className="inline-flex items-center gap-1 text-[#10B981] hover:underline cursor-pointer"
              >
                {copiedKey === 'doc-id' ? (
                  <>
                    <Check className="w-3 h-3" />
                    <span>ID copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy ID</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close share panel"
            className="p-2 rounded-[6px] text-[#D4E4FF] hover:text-[#F9F8F6] hover:bg-white/15 shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-[6px] bg-white/[0.07] border border-[#F59E0B]/60 text-[14px] text-[#F9F8F6]"
            >
              <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {feedback && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-[6px] bg-white/[0.07] border border-[#10B981]/50 text-[14px] text-[#F9F8F6]">
              <Check className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
              <span>{feedback}</span>
            </div>
          )}

          <form onSubmit={handleGrant} className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-[16px] font-semibold text-[#F9F8F6]">
                Grant User Access
              </h3>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenActivity(document);
                }}
                className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#10B981] hover:underline cursor-pointer whitespace-nowrap"
              >
                <Activity className="w-3.5 h-3.5" />
                <span>Open File Activity</span>
              </button>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="share-user-select"
                className="block text-[14px] font-medium text-[#D4E4FF]"
              >
                Target User
              </label>
              <select
                id="share-user-select"
                required
                value={selectedUserId}
                onChange={(e) => setSelectedUserId(e.target.value)}
                className="w-full h-11 px-3.5 rounded-[6px] bg-white/[0.07] border border-white/20 text-[14px] text-[#F9F8F6] focus:border-[#10B981] focus:outline-none"
              >
                <option value="" className="bg-[#0B1220] text-[#F9F8F6]">
                  {availableUsers.length === 0
                    ? 'All users already have access'
                    : 'Select a user (user-1 to user-50)…'}
                </option>
                {availableUsers.map((u) => (
                  <option
                    key={u.id}
                    value={u.id}
                    className="bg-[#0B1220] text-[#F9F8F6]"
                  >
                    {u.roleId} — {u.email} ({u.name})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <span className="block text-[14px] font-medium text-[#D4E4FF]">
                Permission Mode
              </span>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setPermission('view')}
                  className={`p-3 rounded-[6px] border text-left transition-colors cursor-pointer ${
                    permission === 'view'
                      ? 'bg-white/[0.07] border-[#F59E0B] text-[#F9F8F6]'
                      : 'bg-white/[0.05] border-white/20 text-[#D4E4FF] hover:text-[#F9F8F6]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-[14px] font-semibold">
                    <Eye className="w-4 h-4 text-[#F59E0B]" />
                    <span>Read / View</span>
                  </div>
                  <p className="mt-1 text-[12px] text-[#D4E4FF]">
                    Inline preview only. Download blocked on server.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setPermission('download')}
                  className={`p-3 rounded-[6px] border text-left transition-colors cursor-pointer ${
                    permission === 'download'
                      ? 'bg-white/[0.07] border-[#10B981] text-[#F9F8F6]'
                      : 'bg-white/[0.05] border-white/20 text-[#D4E4FF] hover:text-[#F9F8F6]'
                  }`}
                >
                  <div className="flex items-center gap-2 text-[14px] font-semibold">
                    <Download className="w-4 h-4 text-[#10B981]" />
                    <span>Download</span>
                  </div>
                  <p className="mt-1 text-[12px] text-[#D4E4FF]">
                    Permits inline preview and direct download.
                  </p>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !selectedUserId}
              className="w-full h-10 px-4 rounded-[6px] bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-[#F9F8F6] text-[14px] font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>{submitting ? 'Granting access…' : 'Grant Access'}</span>
            </button>
          </form>

          {/* Active User Access */}
          <section className="pt-6 border-t border-white/20 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-semibold text-[#F9F8F6]">
                Active User Access ({activeShares.length})
              </h3>
              <span className="text-[13px] text-[#D4E4FF]">
                Instant revocation
              </span>
            </div>

            {loading ? (
              <div className="space-y-2">
                {[1, 2].map((n) => (
                  <div
                    key={n}
                    className="h-16 rounded-[6px] bg-white/[0.07] animate-pulse"
                  />
                ))}
              </div>
            ) : activeShares.length === 0 ? (
              <p className="py-6 text-center text-[14px] text-[#D4E4FF] rounded-[8px] bg-white/[0.07] border border-white/20">
                Private — Owner only. No other users currently have access.
              </p>
            ) : (
              <div className="divide-y divide-white/15 rounded-[8px] bg-white/[0.07] border border-white/20">
                {activeShares.map((share) => {
                  const shareUrl = `${window.location.origin}/shared/${share.shareToken}`;
                  const isBusy = busyShareId === share.id;
                  return (
                    <div key={share.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[14px] font-semibold text-[#F9F8F6]">
                              {share.recipientRoleId}
                            </span>
                            <span className="text-[13px] text-[#D4E4FF] truncate">
                              {share.recipientEmail}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 p-0.5 rounded-[6px] bg-white/15 border border-white/20 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleChangePermission(share, 'view')}
                            className={`px-2.5 py-1 text-[12px] font-medium rounded-[4px] transition-colors cursor-pointer ${
                              share.permission === 'view'
                                ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                                : 'text-[#D4E4FF] hover:text-[#F9F8F6]'
                            }`}
                          >
                            Read
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              handleChangePermission(share, 'download')
                            }
                            className={`px-2.5 py-1 text-[12px] font-medium rounded-[4px] transition-colors cursor-pointer ${
                              share.permission === 'download'
                                ? 'bg-[#10B981]/20 text-[#10B981]'
                                : 'text-[#D4E4FF] hover:text-[#F9F8F6]'
                            }`}
                          >
                            Download
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3 text-[13px]">
                        <div className="flex items-center gap-3 text-[#D4E4FF]">
                          <span className="font-mono tabular-nums">
                            {formatTimestamp(share.createdAt)}
                          </span>
                          <button
                            type="button"
                            onClick={() => copyText(share.id, shareUrl)}
                            className="inline-flex items-center gap-1 text-[#10B981] hover:underline cursor-pointer whitespace-nowrap"
                          >
                            {copiedKey === share.id ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>Link copied</span>
                              </>
                            ) : (
                              <>
                                <Link2 className="w-3 h-3" />
                                <span>Copy link</span>
                              </>
                            )}
                          </button>
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRevoke(share)}
                          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#F59E0B] hover:text-[#F9F8F6] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <ShieldOff className="w-3.5 h-3.5" />
                          <span>{isBusy ? 'Revoking…' : 'Revoke Access'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {revokedShares.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-[14px] font-medium text-[#D4E4FF]">
                Revoked History ({revokedShares.length})
              </h3>
              <div className="divide-y divide-white/15 rounded-[8px] bg-white/[0.06] border border-white/20">
                {revokedShares.map((share) => (
                  <div
                    key={share.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 text-[13px]"
                  >
                    <div>
                      <span className="font-mono text-[#F9F8F6]">
                        {share.recipientRoleId}
                      </span>{' '}
                      <span className="text-[#D4E4FF]">
                        ({share.recipientEmail}) · Previously {share.permission}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-[#D4E4FF] shrink-0">
                      Revoked{' '}
                      {share.revokedAt ? formatTimestamp(share.revokedAt) : ''}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </motion.div>
  );
}
