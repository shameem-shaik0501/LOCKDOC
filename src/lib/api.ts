export type UserRole = 'user';
export type SharePermission = 'view' | 'download';
export type EffectiveAccessLevel = 'owner' | SharePermission;
export type AuditAction =
  | 'signup'
  | 'login'
  | 'logout'
  | 'upload'
  | 'share'
  | 'permission_change'
  | 'revoke'
  | 'view'
  | 'download'
  | 'delete';

export interface VaultUser {
  id: string;
  roleId: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface UserSummary {
  id: string;
  roleId: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface ActiveSharePreview {
  id: string;
  recipientRoleId: string;
  recipientName: string;
  recipientEmail: string;
  permission: SharePermission;
}

export interface VaultDocument {
  id: string;
  ownerId: string;
  ownerRoleId?: string;
  ownerName: string;
  ownerEmail: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  description: string;
  createdAt: string;
  activeShareCount?: number;
  activeShares?: ActiveSharePreview[];
  activityCount?: number;
  shareId?: string;
  shareToken?: string | null;
  sharedAt?: string;
  shareUpdatedAt?: string;
  accessLevel: EffectiveAccessLevel;
}

export interface DocumentShare {
  id: string;
  documentId: string;
  recipientUserId: string;
  recipientRoleId: string;
  recipientName: string;
  recipientEmail: string;
  grantedByRoleId?: string;
  grantedByName?: string;
  grantedByEmail?: string;
  permission: SharePermission;
  shareToken: string;
  createdAt: string;
  updatedAt: string;
  revokedAt: string | null;
  active: boolean;
}

export interface AuditEntry {
  id: string;
  actorId: string;
  actorEmail: string;
  actorName: string;
  action: AuditAction;
  documentId: string | null;
  documentName: string | null;
  documentOwnerId: string | null;
  targetUserId: string | null;
  targetUserEmail: string | null;
  details: Record<string, unknown>;
  timestamp: string;
}

export interface ChatContact {
  id: string;
  roleId: string;
  name: string;
  email: string;
  role: UserRole;
  lastMessage: string | null;
  lastMessageAt: string | null;
}

export interface ChatMessage {
  id: string;
  senderId: string;
  senderRoleId: string;
  senderName: string;
  recipientId: string;
  documentId: string | null;
  body: string;
  createdAt: string;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let inMemoryToken: string | null = null;

export function setInMemorySessionToken(token: string | null): void {
  inMemoryToken = token;
}

export function getInMemorySessionToken(): string | null {
  return inMemoryToken;
}

function buildHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'LOCKDOC',
    ...extra,
  };
  if (inMemoryToken) {
    headers.Authorization = `Bearer ${inMemoryToken}`;
  }
  return headers;
}

async function requestJson<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const isFormData = options.body instanceof FormData;
  const headers = buildHeaders(
    isFormData ? undefined : {'Content-Type': 'application/json'},
  );

  const response = await fetch(url, {
    ...options,
    credentials: 'include',
    headers: {
      ...headers,
      ...(options.headers as Record<string, string> | undefined),
    },
  });

  const contentType = response.headers.get('content-type') ?? '';
  const data = contentType.includes('application/json')
    ? await response.json()
    : null;

  if (!response.ok) {
    const message =
      (data && typeof data.error === 'string' && data.error) ||
      `Request failed (${response.status})`;
    throw new ApiError(message, response.status);
  }

  return data as T;
}

export const api = {
  signup: async (payload: {
    name: string;
    email: string;
    password: string;
    roleId?: string;
  }) => {
    const res = await requestJson<{user: VaultUser; sessionToken: string}>(
      '/api/auth/signup',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    setInMemorySessionToken(res.sessionToken);
    return res.user;
  },

  login: async (payload: {identifier: string; password: string}) => {
    const res = await requestJson<{user: VaultUser; sessionToken: string}>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    setInMemorySessionToken(res.sessionToken);
    return res.user;
  },

  logout: async () => {
    try {
      await requestJson<{ok: boolean}>('/api/auth/logout', {method: 'POST'});
    } finally {
      setInMemorySessionToken(null);
    }
  },

  getMe: () => requestJson<{user: VaultUser}>('/api/auth/me'),

  listUsers: () => requestJson<{users: UserSummary[]}>('/api/users'),

  uploadDocument: (
    file: File,
    description: string,
    initialGrants?: Array<{userId: string; permission: SharePermission}>,
  ) => {
    const form = new FormData();
    form.append('file', file);
    if (description.trim()) {
      form.append('description', description.trim());
    }
    if (initialGrants && initialGrants.length > 0) {
      form.append('initialGrants', JSON.stringify(initialGrants));
    }
    return requestJson<{document: VaultDocument}>('/api/documents', {
      method: 'POST',
      body: form,
    });
  },

  listOwnedDocuments: () =>
    requestJson<{documents: VaultDocument[]}>('/api/documents/owned'),

  listSharedDocuments: () =>
    requestJson<{documents: VaultDocument[]}>('/api/documents/shared'),

  getDocumentMeta: (documentId: string) =>
    requestJson<{document: VaultDocument}>(
      `/api/documents/${encodeURIComponent(documentId)}`,
    ),

  getSharedTokenMeta: (shareToken: string) =>
    requestJson<{document: VaultDocument}>(
      `/api/shared/${encodeURIComponent(shareToken)}`,
    ),

  deleteDocument: (documentId: string) =>
    requestJson<{deleted: boolean; documentId: string}>(
      `/api/documents/${encodeURIComponent(documentId)}`,
      {method: 'DELETE'},
    ),

  listShares: (documentId: string) =>
    requestJson<{shares: DocumentShare[]}>(
      `/api/documents/${encodeURIComponent(documentId)}/shares`,
    ),

  grantShare: (
    documentId: string,
    userIdOrEmail: string,
    permission: SharePermission,
  ) =>
    requestJson<{share: DocumentShare}>(
      `/api/documents/${encodeURIComponent(documentId)}/shares`,
      {
        method: 'POST',
        body: JSON.stringify({userId: userIdOrEmail, permission}),
      },
    ),

  updateSharePermission: (
    documentId: string,
    shareId: string,
    permission: SharePermission,
  ) =>
    requestJson<{share: DocumentShare}>(
      `/api/documents/${encodeURIComponent(documentId)}/shares/${encodeURIComponent(shareId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({permission}),
      },
    ),

  revokeShare: (documentId: string, shareId: string) =>
    requestJson<{revoked: boolean; shareId: string; revokedAt: string}>(
      `/api/documents/${encodeURIComponent(documentId)}/shares/${encodeURIComponent(shareId)}`,
      {method: 'DELETE'},
    ),

  getAuditLog: (params?: {
    action?: string;
    documentId?: string;
    search?: string;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.action && params.action !== 'all') qs.set('action', params.action);
    if (params?.documentId) qs.set('documentId', params.documentId);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{entries: AuditEntry[]; scope: 'owner'}>(
      `/api/audit${suffix}`,
    );
  },

  getDocumentAuditLog: (documentId: string) =>
    requestJson<{
      documentId: string;
      documentName: string;
      entries: AuditEntry[];
    }>(`/api/documents/${encodeURIComponent(documentId)}/audit`),

  listChatContacts: () =>
    requestJson<{contacts: ChatContact[]}>('/api/messages/contacts'),

  listMessages: (peerId: string) =>
    requestJson<{messages: ChatMessage[]}>(
      `/api/messages/${encodeURIComponent(peerId)}`,
    ),

  sendMessage: (recipientId: string, body: string, documentId?: string) =>
    requestJson<{message: ChatMessage}>('/api/messages', {
      method: 'POST',
      body: JSON.stringify({recipientId, body, documentId}),
    }),

  pollRealtimeEvents: (params?: {
    afterSeq?: number;
    since?: string;
    init?: boolean;
    limit?: number;
  }) => {
    const qs = new URLSearchParams();
    if (params?.init) qs.set('init', '1');
    if (typeof params?.afterSeq === 'number' && Number.isFinite(params.afterSeq)) {
      qs.set('afterSeq', String(Math.floor(params.afterSeq)));
    }
    if (params?.since) qs.set('since', params.since);
    if (params?.limit) qs.set('limit', String(params.limit));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return requestJson<{
      events: Array<Record<string, unknown>>;
      cursor: {seq: number; timestamp: string};
      serverTime: string;
    }>(`/api/realtime/events${suffix}`);
  },

  fetchDocumentBlob: async (
    target: {kind: 'document'; id: string} | {kind: 'shareToken'; token: string},
    mode: 'view' | 'download',
  ): Promise<{blob: Blob; contentType: string}> => {
    const url =
      target.kind === 'document'
        ? `/api/documents/${encodeURIComponent(target.id)}/${mode}`
        : `/api/shared/${encodeURIComponent(target.token)}/${mode}`;

    const response = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      headers: buildHeaders(),
    });

    if (!response.ok) {
      let message = `Access denied (${response.status})`;
      try {
        const errBody = await response.json();
        if (errBody && typeof errBody.error === 'string') {
          message = errBody.error;
        }
      } catch {
        // non-json error body
      }
      throw new ApiError(message, response.status);
    }

    const blob = await response.blob();
    const contentType =
      response.headers.get('content-type') || 'application/octet-stream';
    return {blob, contentType};
  },
};

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return iso;
  }
}
