import {getInMemorySessionToken, type ChatMessage} from './api';

export type RealtimeEvent =
  | {
      type: 'connected';
      userId: string;
      roleId: string;
      timestamp: string;
    }
  | {
      type: 'documents:updated';
      documentId?: string;
      revokedDocumentId?: string;
      reason:
        | 'upload'
        | 'share'
        | 'permission_change'
        | 'revoke'
        | 'delete'
        | 'activity';
      timestamp: string;
    }
  | {
      type: 'audit:updated';
      documentId?: string | null;
      action: string;
      timestamp: string;
    }
  | {
      type: 'chat:message';
      message: ChatMessage;
    };

export interface RealtimeClientHandlers {
  onDocumentsUpdated?: (
    event: Extract<RealtimeEvent, {type: 'documents:updated'}>,
  ) => void;
  onAuditUpdated?: (
    event: Extract<RealtimeEvent, {type: 'audit:updated'}>,
  ) => void;
  onChatMessage?: (message: ChatMessage) => void;
  onReconnect?: () => void;
}

export function connectRealtime(handlers: RealtimeClientHandlers): () => void {
  let closedByClient = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  let hasConnectedOnce = false;

  function buildWsUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getInMemorySessionToken();
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    return `${proto}//${window.location.host}/ws${qs}`;
  }

  function scheduleReconnect() {
    if (closedByClient) return;
    const delayMs = Math.min(1000 * Math.pow(2, attempt), 8000);
    attempt += 1;
    reconnectTimer = setTimeout(openSocket, delayMs);
  }

  function openSocket() {
    if (closedByClient) return;
    try {
      socket = new WebSocket(buildWsUrl());
    } catch {
      scheduleReconnect();
      return;
    }

    socket.onopen = () => {
      attempt = 0;
      if (hasConnectedOnce) {
        handlers.onReconnect?.();
      }
      hasConnectedOnce = true;
    };

    socket.onmessage = (evt) => {
      let data: RealtimeEvent;
      try {
        data = JSON.parse(String(evt.data)) as RealtimeEvent;
      } catch {
        return;
      }

      if (data.type === 'documents:updated') {
        handlers.onDocumentsUpdated?.(data);
      } else if (data.type === 'audit:updated') {
        handlers.onAuditUpdated?.(data);
      } else if (data.type === 'chat:message') {
        handlers.onChatMessage?.(data.message);
      }
    };

    socket.onclose = () => {
      socket = null;
      scheduleReconnect();
    };

    socket.onerror = () => {
      try {
        socket?.close();
      } catch {
        // ignore
      }
    };
  }

  openSocket();

  return () => {
    closedByClient = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (socket) {
      try {
        socket.close(1000, 'Client cleanup');
      } catch {
        // ignore
      }
      socket = null;
    }
  };
}
