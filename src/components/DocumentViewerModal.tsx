import React, {useEffect, useRef, useState} from 'react';
import {Download, FileText, Lock, ShieldAlert, X} from 'lucide-react';
import {motion} from 'motion/react';
import {
  api,
  ApiError,
  formatBytes,
  type VaultDocument,
} from '../lib/api';

export type ViewerTarget =
  | {kind: 'document'; document: VaultDocument}
  | {kind: 'shareToken'; token: string};

interface DocumentViewerModalProps {
  target: ViewerTarget | null;
  onClose: () => void;
  onAuditUpdated?: () => void;
}

export function DocumentViewerModal({
  target,
  onClose,
  onAuditUpdated,
}: DocumentViewerModalProps) {
  const [docMeta, setDocMeta] = useState<VaultDocument | null>(null);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [accessError, setAccessError] = useState<{
    status: number;
    message: string;
  } | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [previewKind, setPreviewKind] = useState<
    'text' | 'image' | 'pdf' | 'binary' | null
  >(null);
  const [textContent, setTextContent] = useState<string>('');
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  const onAuditUpdatedRef = useRef(onAuditUpdated);
  onAuditUpdatedRef.current = onAuditUpdated;

  const targetRef = useRef(target);
  targetRef.current = target;

  const targetKey = target
    ? target.kind === 'document'
      ? `doc:${target.document.id}`
      : `tok:${target.token}`
    : null;

  useEffect(() => {
    const currentTarget = targetRef.current;
    if (!targetKey || !currentTarget) return;

    let active = true;
    let createdUrl: string | null = null;

    async function load() {
      setLoading(true);
      setAccessError(null);
      setDownloadError(null);
      setPreviewKind(null);
      setTextContent('');
      setObjectUrl(null);

      try {
        let meta: VaultDocument;
        if (currentTarget!.kind === 'document') {
          meta = currentTarget!.document;
          if (active) setDocMeta(meta);
        } else {
          const res = await api.getSharedTokenMeta(currentTarget!.token);
          meta = res.document;
          if (active) setDocMeta(meta);
        }

        const fetchTarget =
          currentTarget!.kind === 'document'
            ? ({kind: 'document', id: currentTarget!.document.id} as const)
            : ({kind: 'shareToken', token: currentTarget!.token} as const);

        const {blob, contentType} = await api.fetchDocumentBlob(
          fetchTarget,
          'view',
        );

        if (!active) return;

        onAuditUpdatedRef.current?.();

        const mime = contentType.split(';')[0].trim().toLowerCase();
        if (mime.startsWith('image/')) {
          createdUrl = URL.createObjectURL(blob);
          setObjectUrl(createdUrl);
          setPreviewKind('image');
        } else if (mime === 'application/pdf') {
          createdUrl = URL.createObjectURL(blob);
          setObjectUrl(createdUrl);
          setPreviewKind('pdf');
        } else if (
          mime.startsWith('text/') ||
          mime === 'application/json' ||
          meta.mimeType.startsWith('text/') ||
          meta.mimeType === 'application/json'
        ) {
          const text = await blob.text();
          if (active) {
            setTextContent(text);
            setPreviewKind('text');
          }
        } else {
          setPreviewKind('binary');
        }
      } catch (err) {
        if (!active) return;
        if (err instanceof ApiError) {
          setAccessError({status: err.status, message: err.message});
        } else {
          setAccessError({
            status: 500,
            message: 'Unable to open document from server.',
          });
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    load();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [targetKey]);

  if (!target) return null;

  const canDownload =
    docMeta &&
    (docMeta.accessLevel === 'owner' || docMeta.accessLevel === 'download');

  async function handleDownload() {
    if (!target || !docMeta) return;
    setDownloading(true);
    setDownloadError(null);
    try {
      const fetchTarget =
        target.kind === 'document'
          ? ({kind: 'document', id: target.document.id} as const)
          : ({kind: 'shareToken', token: target.token} as const);

      const {blob} = await api.fetchDocumentBlob(fetchTarget, 'download');
      const url = URL.createObjectURL(blob);
      const a = window.document.createElement('a');
      a.href = url;
      a.download = docMeta.originalName;
      window.document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      onAuditUpdatedRef.current?.();
    } catch (err) {
      setDownloadError(
        err instanceof ApiError
          ? `${err.status}: ${err.message}`
          : 'Download blocked by server.',
      );
    } finally {
      setDownloading(false);
    }
  }

  return (
    <motion.div
      initial={{opacity: 0}}
      animate={{opacity: 1}}
      exit={{opacity: 0}}
      transition={{duration: 0.25, ease: 'linear'}}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="viewer-modal-title"
    >
      <div className="w-full max-w-5xl h-[86vh] rounded-[12px] glass-card-strong flex flex-col overflow-hidden">
        <div className="px-6 py-4 border-b border-white/20 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="viewer-modal-title"
              className="text-[20px] font-semibold text-[#F9F8F6] truncate"
            >
              {docMeta ? docMeta.originalName : 'Opening document…'}
            </h2>
            {docMeta && (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[13px] text-[#D4E4FF]">
                <span>
                  Uploaded by {docMeta.ownerRoleId ?? docMeta.ownerEmail}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {formatBytes(docMeta.sizeBytes)}
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    docMeta.accessLevel === 'owner' ||
                    docMeta.accessLevel === 'download'
                      ? 'text-[#10B981] font-medium'
                      : 'text-[#F59E0B] font-medium'
                  }
                >
                  {docMeta.accessLevel === 'owner'
                    ? 'Owner'
                    : docMeta.accessLevel === 'download'
                      ? 'View & Download'
                      : 'Read / View only'}
                </span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {docMeta && !accessError && canDownload && (
              <button
                type="button"
                disabled={downloading}
                onClick={handleDownload}
                className="px-4 py-2 rounded-[6px] bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-[#F9F8F6] text-[13px] font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>{downloading ? 'Downloading…' : 'Download'}</span>
              </button>
            )}
            {docMeta && !accessError && !canDownload && (
              <span className="inline-flex items-center gap-1.5 text-[13px] text-[#F59E0B] whitespace-nowrap">
                <Lock className="w-3.5 h-3.5" />
                <span>Download restricted</span>
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close document viewer"
              className="p-2 rounded-[6px] text-[#D4E4FF] hover:text-[#F9F8F6] hover:bg-white/15 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {downloadError && (
          <div className="px-6 py-2.5 bg-white/[0.07] border-b border-[#F59E0B]/50 text-[13px] text-[#F9F8F6] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#F59E0B] shrink-0" />
            <span>{downloadError}</span>
          </div>
        )}

        <div className="flex-1 overflow-auto bg-white/[0.07] flex items-center justify-center p-6">
          {loading ? (
            <div className="text-center space-y-3">
              <div className="w-8 h-8 rounded-full border-2 border-[#10B981] border-t-transparent animate-spin mx-auto" />
              <p className="text-[14px] text-[#D4E4FF]">
                Verifying server authorization and streaming file…
              </p>
            </div>
          ) : accessError ? (
            <div className="max-w-md w-full p-8 rounded-[12px] glass-card border-[#F59E0B]/50 text-center space-y-4">
              <div className="w-11 h-11 rounded-[6px] bg-white/[0.07] border border-[#F59E0B]/50 flex items-center justify-center mx-auto">
                <ShieldAlert className="w-5 h-5 text-[#F59E0B]" />
              </div>
              <div className="space-y-1.5">
                <p className="text-[13px] font-mono text-[#F59E0B]">
                  HTTP {accessError.status} · Access refused
                </p>
                <h3 className="text-[20px] font-semibold text-[#F9F8F6]">
                  Unable to reach document
                </h3>
                <p className="text-[14px] text-[#D4E4FF] leading-relaxed">
                  {accessError.message}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-[6px] bg-white/[0.07] hover:bg-white/15 border border-white/20 text-[14px] font-medium text-[#F9F8F6] cursor-pointer"
              >
                Return to vault
              </button>
            </div>
          ) : previewKind === 'image' && objectUrl ? (
            <img
              src={objectUrl}
              alt={docMeta?.originalName || 'Document preview'}
              className="max-w-full max-h-full object-contain rounded-[6px] border border-white/20"
            />
          ) : previewKind === 'pdf' && objectUrl ? (
            <iframe
              src={objectUrl}
              title={docMeta?.originalName || 'PDF preview'}
              className="w-full h-full rounded-[6px] border border-white/20 bg-white/15"
            />
          ) : previewKind === 'text' ? (
            <div className="w-full h-full overflow-auto rounded-[10px] glass-subcard p-6">
              <pre className="font-mono text-[13px] text-[#F9F8F6] whitespace-pre-wrap break-words leading-relaxed">
                {textContent}
              </pre>
            </div>
          ) : (
            <div className="max-w-md w-full p-8 rounded-[12px] glass-card text-center space-y-4">
              <FileText className="w-10 h-10 text-[#D4E4FF] mx-auto" />
              <div className="space-y-1">
                <h3 className="text-[18px] font-semibold text-[#F9F8F6]">
                  Binary file verified
                </h3>
                <p className="text-[14px] text-[#D4E4FF]">
                  Inline browser preview is not supported for{' '}
                  <span className="font-mono text-[#F9F8F6]">
                    {docMeta?.mimeType || 'this file type'}
                  </span>
                  .
                </p>
              </div>
              {canDownload ? (
                <button
                  type="button"
                  disabled={downloading}
                  onClick={handleDownload}
                  className="px-4 py-2 rounded-[6px] bg-[#10B981] hover:bg-[#059669] text-[#F9F8F6] text-[14px] font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Download original file</span>
                </button>
              ) : (
                <p className="text-[13px] text-[#F59E0B]">
                  Your permission is Read / View only; download is blocked on
                  the server.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}
