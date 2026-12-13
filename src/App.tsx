import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  Activity,
  AlertCircle,
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  FolderLock,
  History,
  Inbox,
  LogOut,
  Menu,
  MessageSquare,
  Search,
  Share2,
  Shield,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {AnimatePresence, motion} from 'motion/react';
import {AuditTrailView} from './components/AuditTrailView';
import {AuthScreen} from './components/AuthScreen';
import {DocumentActivityDrawer} from './components/DocumentActivityDrawer';
import {
  DocumentViewerModal,
  type ViewerTarget,
} from './components/DocumentViewerModal';
import {ShareDrawer} from './components/ShareDrawer';
import {UploadModal} from './components/UploadModal';
import {VaultChatPanel} from './components/VaultChatPanel';
import {
  api,
  ApiError,
  formatBytes,
  formatTimestamp,
  type ChatMessage,
  type VaultDocument,
  type VaultUser,
} from './lib/api';
import {connectRealtime} from './lib/realtime';

type PageId = 'owned' | 'shared' | 'activity' | 'messages';

function extractShareTokenFromPath(): string | null {
  const match = window.location.pathname.match(/^\/shared\/([a-f0-9]{64})\/?$/i);
  return match ? match[1] : null;
}

export default function App() {
  const [user, setUser] = useState<VaultUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [pendingShareToken, setPendingShareToken] = useState<string | null>(
    () => extractShareTokenFromPath(),
  );

  const [page, setPage] = useState<PageId>('owned');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [ownedDocs, setOwnedDocs] = useState<VaultDocument[]>([]);
  const [sharedDocs, setSharedDocs] = useState<VaultDocument[]>([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [uploadOpen, setUploadOpen] = useState(false);
  const [shareDoc, setShareDoc] = useState<VaultDocument | null>(null);
  const [activityDoc, setActivityDoc] = useState<VaultDocument | null>(null);
  const [viewerTarget, setViewerTarget] = useState<ViewerTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<VaultDocument | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [auditDocFilter, setAuditDocFilter] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [auditRefreshSignal, setAuditRefreshSignal] = useState(0);
  const [chatSyncSignal, setChatSyncSignal] = useState(0);
  const [latestChatMessage, setLatestChatMessage] =
    useState<ChatMessage | null>(null);
  const [chatDraft, setChatDraft] = useState<{
    targetRoleId?: string;
    text: string;
    documentId?: string;
  } | null>(null);

  const [toast, setToast] = useState<{
    kind: 'success' | 'error';
    message: string;
  } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const showToast = useCallback((kind: 'success' | 'error', message: string) => {
    setToast({kind, message});
    setTimeout(() => {
      setToast((curr) => (curr?.message === message ? null : curr));
    }, 4000);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getMe()
      .then((res) => {
        if (active) {
          setUser(res.user);
          setPage('owned');
        }
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const refreshData = useCallback(
    async (silent = false) => {
      if (!user) return;
      if (!silent) {
        setLoadingDocs(true);
        setDocsError(null);
      }
      try {
        const [ownedRes, sharedRes] = await Promise.all([
          api.listOwnedDocuments(),
          api.listSharedDocuments(),
        ]);
        setOwnedDocs(ownedRes.documents);
        setSharedDocs(sharedRes.documents);
        if (!silent) {
          setDocsError(null);
        }
      } catch (err) {
        if (!silent) {
          setDocsError(
            err instanceof ApiError
              ? err.message
              : 'Unable to load vault documents.',
          );
        }
      } finally {
        if (!silent) {
          setLoadingDocs(false);
        }
      }
    },
    [user],
  );

  useEffect(() => {
    if (user) {
      refreshData();
    }
  }, [user, refreshData]);

  // Real-time WebSocket sync (with automatic visibility-aware polling fallback on serverless)
  useEffect(() => {
    if (!user) return;
    const disconnect = connectRealtime({
      onDocumentsUpdated: (evt) => {
        refreshData(true);
        if (evt.revokedDocumentId) {
          setViewerTarget((curr) => {
            if (
              curr &&
              curr.kind === 'document' &&
              curr.document.id === evt.revokedDocumentId
            ) {
              showToast(
                'error',
                'Your access to this document was revoked by the owner.',
              );
              return null;
            }
            return curr;
          });
        }
      },
      onAuditUpdated: () => {
        setAuditRefreshSignal((n) => n + 1);
      },
      onChatMessage: (msg) => {
        setLatestChatMessage(msg);
      },
      onReconnect: () => {
        refreshData(true);
        setAuditRefreshSignal((n) => n + 1);
        setChatSyncSignal((n) => n + 1);
      },
    });
    return disconnect;
  }, [user, refreshData, showToast]);

  useEffect(() => {
    if (user && pendingShareToken) {
      setViewerTarget({kind: 'shareToken', token: pendingShareToken});
      setPendingShareToken(null);
      window.history.replaceState({}, '', '/');
    }
  }, [user, pendingShareToken]);

  async function handleLogout() {
    await api.logout();
    setUser(null);
    setOwnedDocs([]);
    setSharedDocs([]);
    setShareDoc(null);
    setActivityDoc(null);
    setViewerTarget(null);
    setAuditDocFilter(null);
  }

  async function handleDirectDownload(doc: VaultDocument) {
    try {
      const {blob} = await api.fetchDocumentBlob(
        {kind: 'document', id: doc.id},
        'download',
      );
      const url = URL.createObjectURL(blob);
      const a = window.document.createElement('a');
      a.href = url;
      a.download = doc.originalName;
      window.document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setAuditRefreshSignal((n) => n + 1);
      refreshData();
      showToast('success', `Downloaded ${doc.originalName}`);
    } catch (err) {
      showToast(
        'error',
        err instanceof ApiError
          ? `HTTP ${err.status}: ${err.message}`
          : 'Download refused by server.',
      );
      refreshData();
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteDocument(deleteTarget.id);
      showToast(
        'success',
        `Deleted ${deleteTarget.originalName}. All shares revoked and audit trail preserved.`,
      );
      setDeleteTarget(null);
      await refreshData();
      setAuditRefreshSignal((n) => n + 1);
    } catch (err) {
      showToast(
        'error',
        err instanceof ApiError ? err.message : 'Unable to delete document.',
      );
    } finally {
      setDeleting(false);
    }
  }

  async function copyDocumentId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 1600);
    } catch {
      // ignore
    }
  }

  function handleRequestDownloadAccess(doc: VaultDocument) {
    const ownerLabel = doc.ownerRoleId ?? doc.ownerEmail;
    setChatDraft({
      targetRoleId: doc.ownerRoleId,
      documentId: doc.id,
      text: `Hi ${ownerLabel}, requesting Download permission for "${doc.originalName}".`,
    });
    showToast('success', `Prepared access request to ${ownerLabel} in Vault Chat.`);
  }

  const filteredOwnedDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return ownedDocs;
    return ownedDocs.filter(
      (d) =>
        d.originalName.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q) ||
        (d.activeShares ?? []).some(
          (s) =>
            s.recipientRoleId.toLowerCase().includes(q) ||
            s.recipientEmail.toLowerCase().includes(q),
        ),
    );
  }, [ownedDocs, searchQuery]);

  const filteredSharedDocs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sharedDocs;
    return sharedDocs.filter(
      (d) =>
        d.originalName.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q) ||
        (d.ownerRoleId ?? '').toLowerCase().includes(q) ||
        d.ownerEmail.toLowerCase().includes(q) ||
        d.id.toLowerCase().includes(q),
    );
  }, [sharedDocs, searchQuery]);

  if (!authChecked) {
    return (
      <div className="relative min-h-screen bg-[#0B1D3F] text-[#F9F8F6] flex items-center justify-center overflow-hidden">
        <video
          autoPlay
          loop
          muted
          playsInline
          aria-hidden="true"
          className="fixed inset-0 w-full h-full object-cover pointer-events-none z-0"
        >
          <source src="/assets/aistudio/BGI_f13491fb.mp4" type="video/mp4" />
        </video>
        <div
          aria-hidden="true"
          className="fixed inset-0 bg-[#08152E]/25 pointer-events-none z-0"
        />
        <div className="relative z-10 flex items-center gap-3 text-[15px] text-[#E6F0FF] px-6 py-4 rounded-[12px] glass-card-clear">
          <div className="w-5 h-5 rounded-full border-2 border-[#10B981] border-t-transparent animate-spin" />
          <span>Initializing LOCKDOC…</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        onAuthenticated={(u) => {
          setUser(u);
          setPage('owned');
        }}
        pendingShareToken={pendingShareToken}
      />
    );
  }

  const navItems: Array<{
    id: PageId;
    label: string;
    icon: React.ComponentType<{className?: string}>;
    badge?: number;
  }> = [
    {
      id: 'owned',
      label: 'My Documents',
      icon: FolderLock,
      badge: ownedDocs.length,
    },
    {
      id: 'shared',
      label: 'Shared With Me',
      icon: Inbox,
      badge: sharedDocs.length,
    },
    {id: 'activity', label: 'Audit Trail', icon: History},
    {id: 'messages', label: 'Messages', icon: MessageSquare},
  ];

  const pageMeta: Record<PageId, {title: string; subtitle: string}> = {
    owned: {
      title: 'My Documents',
      subtitle:
        'Only you can share, revoke access, delete, or inspect live Activity on files you upload.',
    },
    shared: {
      title: 'Shared With Me',
      subtitle:
        'Documents shared with you by other users in Read or Download mode, with live Vault Chat.',
    },
    activity: {
      title: 'Audit Trail',
      subtitle:
        'Append-only record of every security-relevant action (upload, share, revoke, view, download, login) scoped strictly to your documents and synced in real time.',
    },
    messages: {
      title: 'Messages',
      subtitle:
        'Chat directly with any user (user-1 to user-10) in real time to coordinate files or request permissions.',
    },
  };

  function navigateTo(nextPage: PageId) {
    setPage(nextPage);
    setMobileMenuOpen(false);
    setSearchQuery('');
    if (nextPage !== 'activity') {
      setAuditDocFilter(null);
    }
  }

  return (
    <div className="relative min-h-screen bg-[#0B1D3F] text-[#F9F8F6] flex overflow-x-hidden">
      {/* Full-bleed Looping Video Background */}
      <video
        autoPlay
        loop
        muted
        playsInline
        aria-hidden="true"
        className="fixed inset-0 w-full h-full object-cover pointer-events-none z-0"
      >
        <source src="/assets/aistudio/BGI_f13491fb.mp4" type="video/mp4" />
      </video>
      <div
        aria-hidden="true"
        className="fixed inset-0 bg-[#08152E]/25 pointer-events-none z-0"
      />

      {/* Desktop Sidebar */}
      <aside className="relative z-10 hidden lg:flex w-64 shrink-0 flex-col glass-sidebar">
        <div className="h-16 px-6 flex items-center gap-3 border-b border-white/20">
          <div className="w-8 h-8 rounded-[8px] bg-white/10 border border-[#10B981]/60 flex items-center justify-center shrink-0">
            <Shield className="w-4 h-4 text-[#10B981]" />
          </div>
          <span className="text-[18px] font-semibold tracking-tight text-[#F9F8F6] whitespace-nowrap">
            LOCKDOC
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-1" aria-label="Vault navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = page === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTo(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-[8px] text-[14px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-white/15 text-[#F9F8F6] border-l-2 border-[#10B981]'
                    : 'text-[#D4E4FF] hover:text-[#F9F8F6] hover:bg-white/10'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[#10B981]' : 'text-[#D4E4FF]'
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {typeof item.badge === 'number' && (
                  <span
                    className={`font-mono text-[12px] tabular-nums ${
                      active ? 'text-[#10B981]' : 'text-[#D4E4FF]'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/20 space-y-3">
          <div className="px-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[13px] font-semibold text-[#10B981]">
                {user.roleId}
              </span>
              <span className="text-[12px] text-[#D4E4FF]">User</span>
            </div>
            <p className="text-[13px] text-[#D4E4FF] truncate mt-0.5">
              {user.email}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-[8px] bg-white/10 hover:bg-white/20 border border-white/20 text-[13px] font-medium text-[#F9F8F6] transition-colors whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 glass-sidebar flex flex-col">
            <div className="h-16 px-5 flex items-center justify-between border-b border-white/20">
              <div className="flex items-center gap-2.5">
                <Shield className="w-5 h-5 text-[#10B981]" />
                <span className="text-[17px] font-semibold text-[#F9F8F6]">
                  LOCKDOC
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 text-[#D4E4FF] hover:text-[#F9F8F6] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = page === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateTo(item.id)}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-[8px] text-[14px] font-medium cursor-pointer ${
                      active
                        ? 'bg-white/15 text-[#F9F8F6] border-l-2 border-[#10B981]'
                        : 'text-[#D4E4FF] hover:text-[#F9F8F6]'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon
                        className={`w-4 h-4 ${
                          active ? 'text-[#10B981]' : 'text-[#D4E4FF]'
                        }`}
                      />
                      <span>{item.label}</span>
                    </span>
                    {typeof item.badge === 'number' && (
                      <span className="font-mono text-[12px] tabular-nums">
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/20 space-y-2">
              <div className="px-2">
                <span className="font-mono text-[13px] font-semibold text-[#10B981]">
                  {user.roleId}
                </span>
                <p className="text-[12px] text-[#D4E4FF] truncate">
                  {user.email}
                </p>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-[8px] bg-white/10 border border-white/20 text-[13px] font-medium text-[#F9F8F6] cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
          <button
            type="button"
            aria-label="Dismiss menu"
            onClick={() => setMobileMenuOpen(false)}
            className="flex-1 bg-black/50 backdrop-blur-xs"
          />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="relative z-10 flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-16 px-4 sm:px-6 border-b border-white/20 bg-white/[0.04] backdrop-blur-xl flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded-[6px] text-[#D4E4FF] hover:text-[#F9F8F6] hover:bg-white/15 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h1 className="text-[22px] sm:text-[26px] font-semibold text-[#F9F8F6] truncate">
              {pageMeta[page].title}
            </h1>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-[6px] bg-[#10B981] hover:bg-[#059669] text-[#F9F8F6] text-[13px] font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>+ UPLOAD DOCUMENT</span>
            </button>
          </div>
        </header>

        {/* Main Scroll Container (1440px max, 1200px content) */}
        <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
          <div className="max-w-[1200px] mx-auto space-y-6">
            {/* Toast */}
            <AnimatePresence>
              {toast && (
                <motion.div
                  initial={{opacity: 0}}
                  animate={{opacity: 1}}
                  exit={{opacity: 0}}
                  transition={{duration: 0.25, ease: 'linear'}}
                  role="status"
                  className={`flex items-center justify-between gap-3 px-4 py-3 rounded-[10px] glass-card text-[14px] ${
                    toast.kind === 'success'
                      ? 'border-[#10B981]/60'
                      : 'border-[#F59E0B]/60'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {toast.kind === 'success' ? (
                      <Check className="w-4 h-4 text-[#10B981] shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0" />
                    )}
                    <span className="text-[#F9F8F6]">{toast.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setToast(null)}
                    aria-label="Dismiss notification"
                    className="text-[#D4E4FF] hover:text-[#F9F8F6] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </motion.div>
              )}
            </AnimatePresence>

            {docsError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-4 rounded-[10px] glass-subcard border-[#F59E0B]/60 text-[14px] text-[#F9F8F6]"
              >
                <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
                <span>{docsError}</span>
              </div>
            )}

            {/* Smooth Slide-In from Right Page Transition (350ms, ease-out) */}
            <AnimatePresence mode="wait">
              <motion.div
                key={page}
                initial={{opacity: 0, x: 24}}
                animate={{opacity: 1, x: 0}}
                exit={{opacity: 0, x: -12}}
                transition={{duration: 0.35, ease: 'easeOut'}}
                className="space-y-6"
              >
                <p className="text-[15px] text-[#D4E4FF]">
                  {pageMeta[page].subtitle}
                </p>

                {/* PAGE 1: MY DOCUMENTS (Owner-only controls) */}
                {page === 'owned' && (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="relative w-full sm:w-80">
                        <Search className="w-4 h-4 text-[#D4E4FF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="search"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search my files or recipients (user-2)…"
                          className="w-full h-10 pl-9 pr-3 rounded-[8px] glass-subcard text-[14px] text-[#F9F8F6] placeholder:text-white/55 focus:border-[#10B981] focus:outline-none"
                        />
                      </div>

                      <div className="flex items-center gap-4 text-[13px] font-mono tabular-nums text-[#D4E4FF]">
                        <span>
                          {filteredOwnedDocs.length}{' '}
                          {filteredOwnedDocs.length === 1 ? 'file' : 'files'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#10B981]">
                          Owner: {user.roleId}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-[12px] glass-card overflow-hidden">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                          <thead>
                            <tr className="border-b border-white/20 text-[13px] font-medium text-[#D4E4FF] bg-white/[0.05]">
                              <th className="py-3.5 pl-5 pr-3">Filename</th>
                              <th className="py-3.5 px-3">Access Status</th>
                              <th className="py-3.5 px-3">Permissions</th>
                              <th className="py-3.5 px-3">Audit Trail</th>
                              <th className="py-3.5 pl-3 pr-5 text-right">
                                Actions
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/15 text-[14px]">
                            {loadingDocs ? (
                              Array.from({length: 3}).map((_, i) => (
                                <tr key={i}>
                                  <td colSpan={5} className="py-4 px-5">
                                    <div className="h-5 rounded bg-white/[0.07] animate-pulse" />
                                  </td>
                                </tr>
                              ))
                            ) : filteredOwnedDocs.length === 0 ? (
                              <tr>
                                <td
                                  colSpan={5}
                                  className="py-14 px-5 text-center space-y-3"
                                >
                                  <FolderLock className="w-8 h-8 text-[#D4E4FF] mx-auto" />
                                  <div className="space-y-1">
                                    <p className="text-[16px] font-medium text-[#F9F8F6]">
                                      No uploaded documents yet
                                    </p>
                                    <p className="text-[14px] text-[#D4E4FF]">
                                      Upload a file to keep it private or share
                                      it in Read / Download mode with specific
                                      users.
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => setUploadOpen(true)}
                                    className="inline-flex items-center gap-2 px-4 py-2 rounded-[6px] bg-[#10B981] hover:bg-[#059669] text-[#F9F8F6] text-[14px] font-semibold cursor-pointer"
                                  >
                                    <Upload className="w-4 h-4" />
                                    <span>+ UPLOAD DOCUMENT</span>
                                  </button>
                                </td>
                              </tr>
                            ) : (
                              filteredOwnedDocs.map((doc) => {
                                const shares = doc.activeShares ?? [];
                                const shareCount =
                                  doc.activeShareCount ?? shares.length;
                                return (
                                  <tr
                                    key={doc.id}
                                    className="hover:bg-white/[0.04] transition-colors"
                                  >
                                    <td className="py-4 pl-5 pr-3">
                                      <div className="flex items-start gap-3 min-w-0">
                                        <FileText className="w-5 h-5 text-[#10B981] shrink-0 mt-0.5" />
                                        <div className="min-w-0">
                                          <div className="font-medium text-[#F9F8F6] truncate max-w-[260px]">
                                            {doc.originalName}
                                          </div>
                                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12px] text-[#D4E4FF] font-mono tabular-nums">
                                            <span>
                                              {formatBytes(doc.sizeBytes)}
                                            </span>
                                            <span aria-hidden="true">·</span>
                                            <span>
                                              {formatTimestamp(doc.createdAt)}
                                            </span>
                                            <span aria-hidden="true">·</span>
                                            <button
                                              type="button"
                                              onClick={() =>
                                                copyDocumentId(doc.id)
                                              }
                                              className="inline-flex items-center gap-1 text-[#10B981] hover:underline cursor-pointer"
                                            >
                                              {copiedId === doc.id ? (
                                                <>
                                                  <Check className="w-3 h-3" />
                                                  <span>Copied</span>
                                                </>
                                              ) : (
                                                <>
                                                  <Copy className="w-3 h-3" />
                                                  <span>
                                                    {doc.id.slice(0, 8)}
                                                  </span>
                                                </>
                                              )}
                                            </button>
                                          </div>
                                          {doc.description && (
                                            <p className="mt-1 text-[13px] text-[#D4E4FF] truncate max-w-[300px]">
                                              {doc.description}
                                            </p>
                                          )}
                                        </div>
                                      </div>
                                    </td>

                                    <td className="py-4 px-3 whitespace-nowrap">
                                      {shareCount > 0 ? (
                                        <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#10B981]">
                                          <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                                          <span>
                                            Shared ({shareCount})
                                          </span>
                                        </span>
                                      ) : (
                                        <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#F59E0B]">
                                          <span className="w-2 h-2 rounded-full bg-[#F59E0B]" />
                                          <span>Private</span>
                                        </span>
                                      )}
                                    </td>

                                    <td className="py-4 px-3">
                                      {shares.length === 0 ? (
                                        <span className="text-[13px] text-[#D4E4FF]">
                                          Owner only ({user.roleId})
                                        </span>
                                      ) : (
                                        <div className="flex flex-wrap gap-1.5 max-w-[260px]">
                                          {shares.map((s) => (
                                            <span
                                              key={s.id}
                                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[4px] font-mono text-[12px] border ${
                                                s.permission === 'download'
                                                  ? 'bg-[#10B981]/15 border-[#10B981]/40 text-[#10B981]'
                                                  : 'bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]'
                                              }`}
                                            >
                                              <span>{s.recipientRoleId}</span>
                                              <span className="opacity-70">
                                                ·
                                              </span>
                                              <span>
                                                {s.permission === 'download'
                                                  ? 'DL'
                                                  : 'Read'}
                                              </span>
                                            </span>
                                          ))}
                                        </div>
                                      )}
                                    </td>

                                    <td className="py-4 px-3 whitespace-nowrap">
                                      <button
                                        type="button"
                                        onClick={() => setActivityDoc(doc)}
                                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-white/[0.08] hover:bg-white/15 border border-[#10B981]/50 text-[13px] font-medium text-[#10B981] transition-colors cursor-pointer"
                                      >
                                        <Activity className="w-3.5 h-3.5" />
                                        <span>
                                          Activity ({doc.activityCount ?? 1})
                                        </span>
                                      </button>
                                    </td>

                                    <td className="py-4 pl-3 pr-5 text-right whitespace-nowrap">
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => setShareDoc(doc)}
                                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#10B981] hover:bg-[#059669] text-[#F9F8F6] text-[13px] font-medium transition-colors cursor-pointer"
                                        >
                                          <Share2 className="w-3.5 h-3.5" />
                                          <span>Share</span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setViewerTarget({
                                              kind: 'document',
                                              document: doc,
                                            })
                                          }
                                          aria-label={`View ${doc.originalName}`}
                                          className="p-2 rounded-[6px] bg-white/[0.08] hover:bg-white/15 border border-white/20 text-[#F9F8F6] transition-colors cursor-pointer"
                                        >
                                          <Eye className="w-4 h-4" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleDirectDownload(doc)
                                          }
                                          aria-label={`Download ${doc.originalName}`}
                                          className="p-2 rounded-[6px] bg-white/[0.08] hover:bg-white/15 border border-white/20 text-[#10B981] transition-colors cursor-pointer"
                                        >
                                          <Download className="w-4 h-4" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setDeleteTarget(doc)}
                                          aria-label={`Delete ${doc.originalName}`}
                                          className="p-2 rounded-[6px] bg-white/[0.08] hover:bg-white/15 border border-white/20 text-[#F59E0B] transition-colors cursor-pointer"
                                        >
                                          <Trash2 className="w-4 h-4" />
                                        </button>
                                      </div>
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
                )}

                {/* PAGE 2: SHARED WITH ME + EMBEDDED CHAT */}
                {page === 'shared' && (
                  <div className="grid lg:grid-cols-12 gap-6 items-start">
                    <div className="lg:col-span-7 space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="relative flex-1">
                          <Search className="w-4 h-4 text-[#D4E4FF] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="search"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search files shared with you or owners…"
                            className="w-full h-10 pl-9 pr-3 rounded-[8px] glass-subcard text-[14px] text-[#F9F8F6] placeholder:text-white/55 focus:border-[#10B981] focus:outline-none"
                          />
                        </div>
                        <span className="text-[13px] font-mono tabular-nums text-[#D4E4FF] shrink-0">
                          {filteredSharedDocs.length} shared
                        </span>
                      </div>

                      <div className="rounded-[12px] glass-card overflow-hidden">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <thead>
                              <tr className="border-b border-white/20 text-[13px] font-medium text-[#D4E4FF] bg-white/[0.05]">
                                <th className="py-3.5 pl-5 pr-3">Filename</th>
                                <th className="py-3.5 px-3">Owner</th>
                                <th className="py-3.5 px-3">Permission</th>
                                <th className="py-3.5 pl-3 pr-5 text-right">
                                  Actions
                                </th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/15 text-[14px]">
                              {loadingDocs ? (
                                Array.from({length: 3}).map((_, i) => (
                                  <tr key={i}>
                                    <td colSpan={4} className="py-4 px-5">
                                      <div className="h-5 rounded bg-white/[0.07] animate-pulse" />
                                    </td>
                                  </tr>
                                ))
                              ) : filteredSharedDocs.length === 0 ? (
                                <tr>
                                  <td
                                    colSpan={4}
                                    className="py-12 px-5 text-center space-y-2"
                                  >
                                    <Inbox className="w-8 h-8 text-[#D4E4FF] mx-auto" />
                                    <p className="text-[15px] font-medium text-[#F9F8F6]">
                                      No documents shared with {user.roleId} yet
                                    </p>
                                    <p className="text-[13px] text-[#D4E4FF]">
                                      When another user grants you Read or
                                      Download access, the file will appear here
                                      instantly.
                                    </p>
                                  </td>
                                </tr>
                              ) : (
                                filteredSharedDocs.map((doc) => {
                                  const canDownload =
                                    doc.accessLevel === 'download';
                                  return (
                                    <tr
                                      key={doc.id}
                                      className="hover:bg-white/[0.04] transition-colors"
                                    >
                                      <td className="py-4 pl-5 pr-3">
                                        <div className="flex items-start gap-2.5 min-w-0">
                                          <FileText className="w-4 h-4 text-[#10B981] shrink-0 mt-0.5" />
                                          <div className="min-w-0">
                                            <div className="font-medium text-[#F9F8F6] truncate max-w-[200px]">
                                              {doc.originalName}
                                            </div>
                                            <div className="text-[12px] font-mono tabular-nums text-[#D4E4FF]">
                                              {formatBytes(doc.sizeBytes)}
                                            </div>
                                          </div>
                                        </div>
                                      </td>

                                      <td className="py-4 px-3 whitespace-nowrap">
                                        <div className="font-mono text-[13px] text-[#F9F8F6]">
                                          {doc.ownerRoleId ?? 'user'}
                                        </div>
                                        <div className="text-[12px] text-[#D4E4FF] truncate max-w-[140px]">
                                          {doc.ownerEmail}
                                        </div>
                                      </td>

                                      <td className="py-4 px-3 whitespace-nowrap">
                                        {canDownload ? (
                                          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#10B981]">
                                            <Download className="w-3.5 h-3.5" />
                                            <span>Download</span>
                                          </span>
                                        ) : (
                                          <span className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#F59E0B]">
                                            <Eye className="w-3.5 h-3.5" />
                                            <span>Read / View</span>
                                          </span>
                                        )}
                                      </td>

                                      <td className="py-4 pl-3 pr-5 text-right whitespace-nowrap">
                                        <div className="inline-flex items-center gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              setViewerTarget({
                                                kind: 'document',
                                                document: doc,
                                              })
                                            }
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-white/[0.08] hover:bg-white/15 border border-white/20 text-[13px] font-medium text-[#F9F8F6] cursor-pointer"
                                          >
                                            <Eye className="w-3.5 h-3.5" />
                                            <span>View</span>
                                          </button>

                                          {canDownload ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleDirectDownload(doc)
                                              }
                                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-[#10B981] hover:bg-[#059669] text-[13px] font-medium text-[#F9F8F6] cursor-pointer"
                                            >
                                              <Download className="w-3.5 h-3.5" />
                                              <span>Download</span>
                                            </button>
                                          ) : (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleRequestDownloadAccess(doc)
                                              }
                                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[6px] bg-white/[0.08] hover:bg-white/15 border border-[#F59E0B]/50 text-[12px] font-medium text-[#F59E0B] cursor-pointer"
                                            >
                                              <MessageSquare className="w-3.5 h-3.5" />
                                              <span>Request DL</span>
                                            </button>
                                          )}
                                        </div>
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

                    {/* Embedded Real-Time User Chat */}
                    <div className="lg:col-span-5">
                      <VaultChatPanel
                        currentUser={user}
                        compact
                        incomingMessage={latestChatMessage}
                        syncSignal={chatSyncSignal}
                        draftRequest={chatDraft}
                        onDraftConsumed={() => setChatDraft(null)}
                      />
                    </div>
                  </div>
                )}

                {/* PAGE 3: AUDIT TRAIL (Owner-scoped append-only ledger) */}
                {page === 'activity' && (
                  <AuditTrailView
                    documentFilterId={auditDocFilter?.id ?? null}
                    documentFilterName={auditDocFilter?.name ?? null}
                    onClearDocumentFilter={() => setAuditDocFilter(null)}
                    refreshSignal={auditRefreshSignal}
                  />
                )}

                {/* PAGE 4: MESSAGES (Full Chat Interface) */}
                {page === 'messages' && (
                  <VaultChatPanel
                    currentUser={user}
                    incomingMessage={latestChatMessage}
                    syncSignal={chatSyncSignal}
                    draftRequest={chatDraft}
                    onDraftConsumed={() => setChatDraft(null)}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </main>
      </div>

      {/* Modals & Drawers */}
      <AnimatePresence>
        {uploadOpen && (
          <UploadModal
            open={uploadOpen}
            onClose={() => setUploadOpen(false)}
            onUploaded={(doc) => {
              showToast(
                'success',
                `Uploaded ${doc.originalName}. Instant Activity monitoring is active.`,
              );
              refreshData();
              setAuditRefreshSignal((n) => n + 1);
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {shareDoc && (
          <ShareDrawer
            document={shareDoc}
            onClose={() => setShareDoc(null)}
            onSharesChanged={() => {
              refreshData();
              setAuditRefreshSignal((n) => n + 1);
            }}
            onOpenActivity={(doc) => setActivityDoc(doc)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {activityDoc && (
          <DocumentActivityDrawer
            document={activityDoc}
            onClose={() => setActivityDoc(null)}
            refreshSignal={auditRefreshSignal}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {viewerTarget && (
          <DocumentViewerModal
            target={viewerTarget}
            onClose={() => setViewerTarget(null)}
            onAuditUpdated={() => {
              setAuditRefreshSignal((n) => n + 1);
              refreshData();
            }}
          />
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {deleteTarget && (
          <motion.div
            initial={{opacity: 0}}
            animate={{opacity: 1}}
            exit={{opacity: 0}}
            transition={{duration: 0.25, ease: 'linear'}}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-modal-title"
          >
            <div className="w-full max-w-md rounded-[12px] glass-card-strong p-6 space-y-4">
              <div className="space-y-1.5">
                <h2
                  id="delete-modal-title"
                  className="text-[18px] font-semibold text-[#F9F8F6]"
                >
                  Delete document?
                </h2>
                <p className="text-[14px] text-[#D4E4FF] leading-relaxed">
                  Deleting{' '}
                  <span className="text-[#F9F8F6] font-medium">
                    {deleteTarget.originalName}
                  </span>{' '}
                  immediately revokes all active shares and removes the stored
                  file. Historical Activity entries remain immutable in the
                  audit log.
                </p>
              </div>
              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setDeleteTarget(null)}
                  className="px-4 py-2 rounded-[6px] text-[14px] font-medium text-[#D4E4FF] hover:text-[#F9F8F6] hover:bg-white/15 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={handleConfirmDelete}
                  className="px-4 py-2 rounded-[6px] bg-[#F59E0B] hover:bg-[#D97706] disabled:opacity-50 text-[#070B12] text-[14px] font-semibold cursor-pointer"
                >
                  {deleting ? 'Deleting…' : 'Delete Permanently'}
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
