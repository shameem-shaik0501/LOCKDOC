import React, {useCallback, useEffect, useRef, useState} from 'react';
import {MessageSquare, Send} from 'lucide-react';
import {
  api,
  formatTimestamp,
  type ChatContact,
  type ChatMessage,
  type VaultUser,
} from '../lib/api';

interface VaultChatPanelProps {
  currentUser: VaultUser;
  compact?: boolean;
  incomingMessage?: ChatMessage | null;
  syncSignal?: number;
  draftRequest?: {
    targetRoleId?: string;
    text: string;
    documentId?: string;
  } | null;
  onDraftConsumed?: () => void;
}

export function VaultChatPanel({
  currentUser,
  compact = false,
  incomingMessage = null,
  syncSignal = 0,
  draftRequest,
  onDraftConsumed,
}: VaultChatPanelProps) {
  const [contacts, setContacts] = useState<ChatContact[]>([]);
  const [selectedContactId, setSelectedContactId] = useState<string | null>(
    null,
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [body, setBody] = useState('');
  const [pendingDocId, setPendingDocId] = useState<string | undefined>(
    undefined,
  );
  const [sending, setSending] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  const loadContacts = useCallback(async () => {
    try {
      const res = await api.listChatContacts();
      setContacts(res.contacts);
      setSelectedContactId((prev) => {
        if (prev && res.contacts.some((c) => c.id === prev)) return prev;
        return res.contacts[0]?.id ?? null;
      });
    } catch {
      // ignore transient error
    }
  }, []);

  const loadMessages = useCallback(async (peerId: string) => {
    try {
      const res = await api.listMessages(peerId);
      setMessages(res.messages);
    } catch {
      // ignore transient error
    }
  }, []);

  // Initial load + resync on WebSocket reconnect
  useEffect(() => {
    loadContacts();
  }, [loadContacts, syncSignal]);

  useEffect(() => {
    if (!selectedContactId) return;
    loadMessages(selectedContactId);
  }, [selectedContactId, syncSignal, loadMessages]);

  // Real-time WebSocket message delivery (idempotent append)
  useEffect(() => {
    if (!incomingMessage) return;
    const isForActiveThread =
      selectedContactId !== null &&
      ((incomingMessage.senderId === selectedContactId &&
        incomingMessage.recipientId === currentUser.id) ||
        (incomingMessage.senderId === currentUser.id &&
          incomingMessage.recipientId === selectedContactId));

    if (isForActiveThread) {
      setMessages((prev) =>
        prev.some((m) => m.id === incomingMessage.id)
          ? prev
          : [...prev, incomingMessage],
      );
    }

    setContacts((prev) =>
      prev.map((c) => {
        const peerId =
          incomingMessage.senderId === currentUser.id
            ? incomingMessage.recipientId
            : incomingMessage.senderId;
        if (c.id !== peerId) return c;
        return {
          ...c,
          lastMessage: incomingMessage.body,
          lastMessageAt: incomingMessage.createdAt,
        };
      }),
    );
  }, [incomingMessage, selectedContactId, currentUser.id]);

  // Handle pre-filled "Request Download" draft to a document's owner
  useEffect(() => {
    if (!draftRequest || contacts.length === 0) return;
    const preferred =
      (draftRequest.targetRoleId
        ? contacts.find(
            (c) =>
              c.roleId.toLowerCase() ===
              draftRequest.targetRoleId!.toLowerCase(),
          )
        : undefined) || contacts[0];
    if (preferred) {
      setSelectedContactId(preferred.id);
    }
    setBody(draftRequest.text);
    setPendingDocId(draftRequest.documentId);
    onDraftConsumed?.();
  }, [draftRequest, contacts, onDraftConsumed]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({behavior: 'smooth'});
  }, [messages.length]);

  const selectedContact = contacts.find((c) => c.id === selectedContactId);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedContactId || !body.trim()) return;
    setSending(true);
    try {
      const res = await api.sendMessage(
        selectedContactId,
        body.trim(),
        pendingDocId,
      );
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id)
          ? prev
          : [...prev, res.message],
      );
      setBody('');
      setPendingDocId(undefined);
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      className={`rounded-[12px] glass-card flex flex-col overflow-hidden ${
        compact ? 'h-[560px]' : 'h-[660px]'
      }`}
    >
      {/* Header */}
      <div className="px-4 py-3.5 border-b border-white/20 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-[#10B981] shrink-0" />
          <h2 className="text-[16px] font-semibold text-[#F9F8F6] truncate">
            Vault Chat
          </h2>
        </div>
        <span className="text-[12px] font-mono text-[#D4E4FF] shrink-0">
          {selectedContact ? selectedContact.roleId : 'Select user'}
        </span>
      </div>

      {/* Contact Selector Tabs */}
      <div className="px-3 py-2.5 border-b border-white/20 bg-white/[0.05] flex items-center gap-1.5 overflow-x-auto">
        {contacts.map((c) => {
          const active = c.id === selectedContactId;
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedContactId(c.id)}
              className={`px-3 py-1.5 rounded-[6px] text-[12px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-[#10B981] text-[#F9F8F6]'
                  : 'bg-white/15 text-[#D4E4FF] border border-white/20 hover:text-[#F9F8F6]'
              }`}
            >
              {c.roleId}
            </button>
          );
        })}
      </div>

      {/* Messages List */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-white/[0.04]">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <p className="text-[14px] font-medium text-[#F9F8F6]">
              Start a conversation with {selectedContact?.roleId ?? 'another user'}
            </p>
            <p className="mt-1 text-[13px] text-[#D4E4FF] max-w-xs">
              Message other users (user-1 to user-10) to coordinate shared
              documents or request Read / Download access from a file owner.
            </p>
          </div>
        ) : (
          messages.map((m) => {
            const isMine = m.senderId === currentUser.id;
            return (
              <div
                key={m.id}
                className={`flex flex-col ${
                  isMine ? 'items-end' : 'items-start'
                }`}
              >
                <div className="flex items-center gap-2 text-[11px] font-mono text-[#D4E4FF] mb-1">
                  <span className="text-[#10B981]">{m.senderRoleId}</span>
                  <span className="tabular-nums">
                    {formatTimestamp(m.createdAt)}
                  </span>
                </div>
                <div
                  className={`max-w-[85%] px-3.5 py-2.5 rounded-[8px] text-[14px] leading-relaxed break-words ${
                    isMine
                      ? 'bg-[#10B981]/20 border border-[#10B981]/50 text-[#F9F8F6]'
                      : 'glass-subcard text-[#F9F8F6]'
                  }`}
                >
                  {m.body}
                </div>
              </div>
            );
          })
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={handleSend}
        className="p-3 border-t border-white/20 bg-white/[0.04] flex items-center gap-2"
      >
        <input
          type="text"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder={
            selectedContact
              ? `Message ${selectedContact.roleId}…`
              : 'Select a user…'
          }
          disabled={!selectedContactId}
          className="flex-1 h-10 px-3 rounded-[6px] bg-white/[0.07] border border-white/20 text-[14px] text-[#F9F8F6] placeholder:text-white/55 focus:border-[#10B981] focus:outline-none"
        />
        <button
          type="submit"
          disabled={sending || !selectedContactId || !body.trim()}
          className="h-10 px-4 rounded-[6px] bg-[#10B981] hover:bg-[#059669] disabled:opacity-50 text-[#F9F8F6] text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
        >
          <Send className="w-3.5 h-3.5" />
          <span>Send</span>
        </button>
      </form>
    </div>
  );
}
