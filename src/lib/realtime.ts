import {api, ApiError, getInMemorySessionToken, type ChatMessage} from './api';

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

const BASE_POLL_INTERVAL_MS = 2500;
const MAX_POLL_BACKOFF_MS = 15000;
const MAX_INITIAL_WS_FAILURES = 2;

export function connectRealtime(handlers: RealtimeClientHandlers): () => void {
  let closedByClient = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let wsAttempt = 0;
  let initialWsFailures = 0;
  let hasConnectedOnce = false;
  let usingCursorPolling = false;

  // Incremental cursor state for stateless serverless polling (Vercel + MongoDB Atlas)
  let cursorInitialized = false;
  let lastSeq: number | undefined;
  let lastSince: string | undefined;
  let pollFailureCount = 0;
  let pollInFlight = false;

  function dispatchEvent(data: RealtimeEvent): void {
    if (data.type === 'documents:updated') {
      handlers.onDocumentsUpdated?.(data);
    } else if (data.type === 'audit:updated') {
      handlers.onAuditUpdated?.(data);
    } else if (data.type === 'chat:message') {
      handlers.onChatMessage?.(data.message);
    }
  }

  function buildWsUrl(): string {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const token = getInMemorySessionToken();
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    return `${proto}//${window.location.host}/ws${qs}`;
  }

  function scheduleNextPoll(delayMs: number) {
    if (closedByClient || !usingCursorPolling) return;
    if (pollTimer) {
      clearTimeout(pollTimer);
    }
    pollTimer = setTimeout(() => {
      pollTimer = null;
      void runCursorPoll();
    }, delayMs);
  }

  async function runCursorPoll(): Promise<void> {
    if (closedByClient || !usingCursorPolling || pollInFlight) return;
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      scheduleNextPoll(BASE_POLL_INTERVAL_MS);
      return;
    }

    pollInFlight = true;
    try {
      const res = !cursorInitialized
        ? await api.pollRealtimeEvents({init: true})
        : await api.pollRealtimeEvents({
            afterSeq: lastSeq,
            since: lastSeq === undefined ? lastSince : undefined,
          });

      if (closedByClient) return;

      cursorInitialized = true;
      lastSeq = res.cursor.seq;
      lastSince = res.cursor.timestamp;

      const recoveredFromFailure = pollFailureCount > 0;
      pollFailureCount = 0;

      if (recoveredFromFailure) {
        handlers.onReconnect?.();
      }

      for (const raw of res.events) {
        if (raw && typeof raw.type === 'string') {
          dispatchEvent(raw as unknown as RealtimeEvent);
        }
      }

      scheduleNextPoll(BASE_POLL_INTERVAL_MS);
    } catch (err) {
      if (closedByClient) return;
      // Stop polling if the user's session was revoked or expired
      if (err instanceof ApiError && err.status === 401) {
        return;
      }
      pollFailureCount += 1;
      const backoff = Math.min(
        BASE_POLL_INTERVAL_MS * Math.pow(2, pollFailureCount),
        MAX_POLL_BACKOFF_MS,
      );
      scheduleNextPoll(backoff);
    } finally {
      pollInFlight = false;
    }
  }

  function startCursorPolling() {
    if (closedByClient || usingCursorPolling) return;
    usingCursorPolling = true;
    void runCursorPoll();
  }

  function handleVisibilityChange() {
    if (
      usingCursorPolling &&
      !closedByClient &&
      document.visibilityState === 'visible'
    ) {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
      void runCursorPoll();
    }
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  function scheduleWsReconnect() {
    if (closedByClient || usingCursorPolling) return;
    // Serverless hosts (e.g. Vercel) do not support persistent /ws upgrades.
    // After 2 consecutive initial failures, switch cleanly to DB-backed incremental cursor polling.
    if (!hasConnectedOnce) {
      initialWsFailures += 1;
      if (initialWsFailures >= MAX_INITIAL_WS_FAILURES) {
        startCursorPolling();
        return;
      }
    }
    const delayMs = Math.min(1000 * Math.pow(2, wsAttempt), 8000);
    wsAttempt += 1;
    reconnectTimer = setTimeout(openSocket, delayMs);
  }

  function openSocket() {
    if (closedByClient || usingCursorPolling) return;
    try {
      socket = new WebSocket(buildWsUrl());
    } catch {
      scheduleWsReconnect();
      return;
    }

    socket.onopen = () => {
      wsAttempt = 0;
      initialWsFailures = 0;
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
      dispatchEvent(data);
    };

    socket.onclose = () => {
      socket = null;
      scheduleWsReconnect();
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
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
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
