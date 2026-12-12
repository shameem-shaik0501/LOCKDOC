import React, {useEffect, useRef, useState} from 'react';
import {AlertCircle, Check, FileText, Lock, Upload, X} from 'lucide-react';
import {motion} from 'motion/react';
import {
  api,
  ApiError,
  formatBytes,
  type SharePermission,
  type UserSummary,
  type VaultDocument,
} from '../lib/api';

interface UploadModalProps {
  open: boolean;
  onClose: () => void;
  onUploaded: (doc: VaultDocument) => void;
}

export function UploadModal({open, onClose, onUploaded}: UploadModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [description, setDescription] = useState('');
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [users, setUsers] = useState<UserSummary[]>([]);
  const [selectedGrants, setSelectedGrants] = useState<
    Record<string, SharePermission>
  >({});

  useEffect(() => {
    if (!open) return;
    let active = true;
    api
      .listUsers()
      .then((res) => {
        if (active) setUsers(res.users);
      })
      .catch(() => {
        // non-blocking
      });
    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  function resetAndClose() {
    setFile(null);
    setDescription('');
    setSelectedGrants({});
    setError(null);
    setDragging(false);
    onClose();
  }

  function selectFile(candidate: File | null | undefined) {
    if (!candidate) return;
    if (candidate.size > 25 * 1024 * 1024) {
      setError('File exceeds the 25 MB maximum upload size.');
      return;
    }
    setError(null);
    setFile(candidate);
  }

  function toggleUser(userId: string) {
    setSelectedGrants((prev) => {
      const next = {...prev};
      if (next[userId]) {
        delete next[userId];
      } else {
        next[userId] = 'view';
      }
      return next;
    });
  }

  function setUserPermission(userId: string, perm: SharePermission) {
    setSelectedGrants((prev) => ({...prev, [userId]: perm}));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file) {
      setError('Choose a file to upload to LOCKDOC.');
      return;
    }
    setUploading(true);
    setError(null);
    try {
      const grants = Object.entries(selectedGrants).map(
        ([userId, permission]) => ({userId, permission}),
      );
      const {document} = await api.uploadDocument(file, description, grants);
      onUploaded(document);
      resetAndClose();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'Upload failed. Please try again.',
      );
    } finally {
      setUploading(false);
    }
  }

  const selectedCount = Object.keys(selectedGrants).length;

  return (
    <motion.div
      initial={{opacity: 0}}
      animate={{opacity: 1}}
      exit={{opacity: 0}}
      transition={{duration: 0.25, ease: 'linear'}}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
    >
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-[12px] glass-card-strong overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/20">
          <div>
            <h2
              id="upload-modal-title"
              className="text-[20px] font-semibold text-[#F9F8F6]"
            >
              Upload Document
            </h2>
            <p className="text-[14px] text-[#D4E4FF] mt-0.5">
              Upload a private file and optionally grant Read or Download access
              to specific users. Only you can manage its permissions or view its
              activity.
            </p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close upload dialog"
            className="p-2 rounded-[6px] text-[#D4E4FF] hover:text-[#F9F8F6] hover:bg-white/15 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="flex-1 overflow-y-auto p-6 space-y-6"
        >
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2.5 p-3.5 rounded-[6px] bg-white/[0.07] border border-[#F59E0B]/60 text-[14px] text-[#F9F8F6]"
            >
              <AlertCircle className="w-4 h-4 text-[#F59E0B] shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* File Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              selectFile(e.dataTransfer.files?.[0]);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-[8px] border border-dashed p-6 text-center cursor-pointer transition-colors ${
              dragging
                ? 'border-[#10B981] bg-[#10B981]/10'
                : file
                  ? 'border-[#10B981]/60 bg-white/[0.07]'
                  : 'border-white/25 bg-white/[0.06] hover:border-white/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              className="hidden"
              onChange={(e) => selectFile(e.target.files?.[0])}
            />
            {file ? (
              <div className="space-y-1.5">
                <FileText className="w-7 h-7 text-[#10B981] mx-auto" />
                <p className="text-[15px] font-medium text-[#F9F8F6] break-all">
                  {file.name}
                </p>
                <p className="text-[13px] text-[#D4E4FF] font-mono tabular-nums">
                  {formatBytes(file.size)} ·{' '}
                  {file.type || 'application/octet-stream'}
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <Upload className="w-7 h-7 text-[#D4E4FF] mx-auto" />
                <p className="text-[15px] font-medium text-[#F9F8F6]">
                  Drop a document here, or click to select
                </p>
                <p className="text-[14px] text-[#D4E4FF]">
                  PDF, TXT, CSV, JSON, images, or office files up to 25 MB
                </p>
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="doc-description"
              className="block text-[14px] font-medium text-[#D4E4FF]"
            >
              Document description (optional)
            </label>
            <input
              id="doc-description"
              type="text"
              maxLength={400}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Q4 compliance package, internal architecture brief…"
              className="w-full h-10 px-3.5 rounded-[6px] bg-white/[0.07] border border-white/20 text-[15px] text-[#F9F8F6] placeholder:text-white/55 focus:border-[#10B981] focus:outline-none"
            />
          </div>

          {/* Optional Immediate User Access Assignment */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] font-medium text-[#F9F8F6]">
                Grant User Access (optional — {selectedCount} selected)
              </span>
              <span className="text-[13px] text-[#D4E4FF]">
                Leave unselected to keep strictly private
              </span>
            </div>

            <div className="rounded-[8px] bg-white/[0.07] border border-white/20 divide-y divide-white/15 max-h-56 overflow-y-auto">
              {users.map((u) => {
                const activePerm = selectedGrants[u.id];
                const isSelected = Boolean(activePerm);
                return (
                  <div
                    key={u.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => toggleUser(u.id)}
                      className="flex items-center gap-3 text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <span
                        className={`w-4 h-4 rounded-[4px] border flex items-center justify-center shrink-0 transition-colors ${
                          isSelected
                            ? 'bg-[#10B981] border-[#10B981] text-[#070B12]'
                            : 'border-white/25 bg-white/15'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <span className="font-mono text-[13px] font-medium text-[#F9F8F6] shrink-0">
                        {u.roleId}
                      </span>
                      <span className="text-[13px] text-[#D4E4FF] truncate">
                        {u.email}
                      </span>
                    </button>

                    {isSelected && (
                      <div className="flex items-center gap-1 p-0.5 rounded-[6px] bg-white/15 border border-white/20 shrink-0">
                        <button
                          type="button"
                          onClick={() => setUserPermission(u.id, 'view')}
                          className={`px-2.5 py-1 text-[12px] font-medium rounded-[4px] transition-colors cursor-pointer ${
                            activePerm === 'view'
                              ? 'bg-[#F59E0B]/20 text-[#F59E0B]'
                              : 'text-[#D4E4FF] hover:text-[#F9F8F6]'
                          }`}
                        >
                          Read / View
                        </button>
                        <button
                          type="button"
                          onClick={() => setUserPermission(u.id, 'download')}
                          className={`px-2.5 py-1 text-[12px] font-medium rounded-[4px] transition-colors cursor-pointer ${
                            activePerm === 'download'
                              ? 'bg-[#10B981]/20 text-[#10B981]'
                              : 'text-[#D4E4FF] hover:text-[#F9F8F6]'
                          }`}
                        >
                          Download
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 text-[13px] text-[#D4E4FF]">
            <Lock className="w-4 h-4 text-[#10B981] shrink-0" />
            <span>
              Activity monitoring is enabled instantaneously once this file is
              uploaded.
            </span>
          </div>

          <div className="flex items-center justify-end gap-3 pt-4 border-t border-white/20">
            <button
              type="button"
              onClick={resetAndClose}
              className="px-4 py-2 rounded-[6px] text-[14px] font-medium text-[#D4E4FF] hover:text-[#F9F8F6] hover:bg-white/15 transition-colors whitespace-nowrap cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!file || uploading}
              className="px-5 py-2 rounded-[6px] bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-[#F9F8F6] text-[14px] font-semibold transition-colors whitespace-nowrap cursor-pointer"
            >
              {uploading ? 'Uploading file…' : '+ UPLOAD DOCUMENT'}
            </button>
          </div>
        </form>
      </div>
    </motion.div>
  );
}
