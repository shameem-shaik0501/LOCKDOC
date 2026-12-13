import type {IncomingMessage, Server as HttpServer} from 'http';
import {WebSocket, WebSocketServer} from 'ws';
import {
  authenticateSessionToken,
  parseCookieHeader,
  SESSION_COOKIE_NAME,
} from './security.ts';

export type RealtimeServerEvent =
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
      reason: 'upload' | 'share' | 'permission_change' | 'revoke' | 'delete' | 'activity';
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
      message: {
        id: string;
        senderId: string;
        senderRoleId: string;
        senderName: string;
        recipientId: string;
        documentId: string | null;
        body: string;
        createdAt: string;
      };
    };

interface AuthedSocket extends WebSocket {
  userId?: string;
  sessionId?: string;
  isAlive?: boolean;
}

/**
 * Privacy-scoped WebSocket hub.
 * Every connected socket is authenticated against SQLite sessions and indexed strictly by userId.
 * Events are only delivered to explicitly authorized target userIds — never broadcast globally.
 */
export class RealtimeHub {
  private readonly wss = new WebSocketServer({noServer: true});
  private readonly socketsByUser = new Map<string, Set<AuthedSocket>>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  attach(httpServer: HttpServer): void {
    httpServer.on('upgrade', async (req: IncomingMessage, socket, head) => {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', 'http://localhost');
      } catch {
        socket.destroy();
        return;
      }

      if (url.pathname !== '/ws') {
        return;
      }

      const queryToken = url.searchParams.get('token')?.trim() ?? '';
      const cookies = parseCookieHeader(req.headers.cookie);
      const cookieToken = cookies[SESSION_COOKIE_NAME] ?? '';
      const rawToken = queryToken.length >= 32 ? queryToken : cookieToken;

      let auth: Awaited<ReturnType<typeof authenticateSessionToken>> = null;
      try {
        auth = await authenticateSessionToken(rawToken);
      } catch {
        auth = null;
      }
      if (!auth) {
        socket.write(
          'HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
        );
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        const authed = ws as AuthedSocket;
        authed.userId = auth.user.id;
        authed.sessionId = auth.sessionId;
        authed.isAlive = true;

        let bucket = this.socketsByUser.get(auth.user.id);
        if (!bucket) {
          bucket = new Set();
          this.socketsByUser.set(auth.user.id, bucket);
        }
        bucket.add(authed);

        authed.on('pong', () => {
          authed.isAlive = true;
        });

        authed.on('close', () => {
          this.removeSocket(authed);
        });

        authed.on('error', () => {
          this.removeSocket(authed);
        });

        this.send(authed, {
          type: 'connected',
          userId: auth.user.id,
          roleId: auth.user.roleId,
          timestamp: new Date().toISOString(),
        });
      });
    });

    this.heartbeatTimer = setInterval(() => {
      for (const bucket of this.socketsByUser.values()) {
        for (const ws of bucket) {
          if (ws.isAlive === false) {
            this.removeSocket(ws);
            ws.terminate();
            continue;
          }
          ws.isAlive = false;
          try {
            ws.ping();
          } catch {
            this.removeSocket(ws);
          }
        }
      }
    }, 25000);

    httpServer.on('close', () => {
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.wss.close();
    });
  }

  private removeSocket(ws: AuthedSocket): void {
    const uid = ws.userId;
    if (!uid) return;
    const bucket = this.socketsByUser.get(uid);
    if (!bucket) return;
    bucket.delete(ws);
    if (bucket.size === 0) {
      this.socketsByUser.delete(uid);
    }
  }

  private send(ws: AuthedSocket, event: RealtimeServerEvent): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(event));
    } catch {
      this.removeSocket(ws);
    }
  }

  private persistEvents(
    userIds: Iterable<string>,
    event: RealtimeServerEvent,
  ): void {
    if (event.type === 'connected') return;
    import('./db.ts')
      .then(({getStore}) =>
        getStore().appendRealtimeEvents(
          userIds,
          event.type,
          event as unknown as Record<string, unknown>,
        ),
      )
      .catch(() => {
        // Non-fatal: WebSocket push still completes even if event log write fails
      });
  }

  emitToUser(userId: string, event: RealtimeServerEvent): void {
    this.persistEvents([userId], event);
    const bucket = this.socketsByUser.get(userId);
    if (!bucket || bucket.size === 0) return;
    for (const ws of bucket) {
      this.send(ws, event);
    }
  }

  emitToUsers(userIds: Iterable<string>, event: RealtimeServerEvent): void {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) return;
    this.persistEvents(unique, event);
    for (const uid of unique) {
      const bucket = this.socketsByUser.get(uid);
      if (!bucket || bucket.size === 0) continue;
      for (const ws of bucket) {
        this.send(ws, event);
      }
    }
  }

  disconnectSession(userId: string, sessionId: string): void {
    const bucket = this.socketsByUser.get(userId);
    if (!bucket) return;
    for (const ws of bucket) {
      if (ws.sessionId === sessionId) {
        this.removeSocket(ws);
        try {
          ws.close(1000, 'Logged out');
        } catch {
          // ignore
        }
      }
    }
  }
}
