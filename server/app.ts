import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import express, {type NextFunction, type Request, type Response} from 'express';
import multer from 'multer';
import type {RealtimeServerEvent} from './realtime.ts';
import {
  appendAuditLog,
  getStore,
  type AuditLogRow,
  type DocumentRow,
  type SharePermission,
  type UserRow,
} from './db.ts';
import {
  applyNoCacheSecurityHeaders,
  authorizeDocumentAccess,
  authorizeShareTokenAccess,
  clearSessionCookie,
  createSession,
  getSafeInlineMimeType,
  hashPassword,
  isValidEmail,
  isValidPermission,
  requireAuth,
  revokeSessionById,
  sanitizeHeaderFilename,
  setSessionCookie,
  toSafeUser,
  validatePasswordPolicy,
  verifyPassword,
  type AuthenticatedRequest,
} from './security.ts';

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

export interface RealtimeEmitter {
  emitToUser(userId: string, event: RealtimeServerEvent): void;
  emitToUsers(userIds: Iterable<string>, event: RealtimeServerEvent): void;
  disconnectSession(userId: string, sessionId: string): void;
}

export const noopRealtimeEmitter: RealtimeEmitter = {
  emitToUser() {},
  emitToUsers() {},
  disconnectSession() {},
};

/**
 * Serverless-compatible RealtimeEmitter for Vercel Functions.
 * Persists strictly user-scoped events to MongoDB (or local SQLite) so clients
 * polling GET /api/realtime/events receive live chat, revocations, shares, and
 * audit updates across stateless serverless instances.
 */
export const databaseRealtimeEmitter: RealtimeEmitter = {
  emitToUser(userId, event) {
    if (event.type === 'connected') return;
    getStore()
      .appendRealtimeEvents(
        [userId],
        event.type,
        event as unknown as Record<string, unknown>,
      )
      .catch(() => {});
  },
  emitToUsers(userIds, event) {
    if (event.type === 'connected') return;
    getStore()
      .appendRealtimeEvents(
        userIds,
        event.type,
        event as unknown as Record<string, unknown>,
      )
      .catch(() => {});
  },
  disconnectSession() {},
};

// Memory storage avoids ephemeral/read-only filesystem issues on serverless (Vercel)
// and persists payloads directly into MongoDB GridFS (or local upload dir in SQLite mode).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
  },
});

function asyncRoute(
  fn: (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction,
  ) => Promise<void>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req as AuthenticatedRequest, res, next).catch((err) => {
      if (!res.headersSent) {
        console.error(
          '[LOCKDOC] Route error:',
          err instanceof Error ? err.message : 'Unknown error',
        );
        res.status(500).json({error: 'Internal server error'});
      }
    });
  };
}

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as {code?: unknown}).code;
  if (code === 11000) return true;
  const msg = err instanceof Error ? err.message : '';
  return msg.includes('UNIQUE') || msg.includes('E11000');
}

function sortRoleIdsNaturally(a: string, b: string): number {
  const pa = a.match(/^([a-z]+)-(\d+)$/i);
  const pb = b.match(/^([a-z]+)-(\d+)$/i);
  if (pa && pb && pa[1].toLowerCase() === pb[1].toLowerCase()) {
    return Number(pa[2]) - Number(pb[2]);
  }
  return a.localeCompare(b);
}

function serializeAuditRow(row: AuditLogRow) {
  let parsedDetails: Record<string, unknown> = {};
  try {
    parsedDetails = JSON.parse(row.details);
  } catch {
    parsedDetails = {};
  }
  return {
    id: row.id,
    actorId: row.actor_id,
    actorEmail: row.actor_email,
    actorName: row.actor_name,
    action: row.action,
    documentId: row.document_id,
    documentName: row.document_name,
    documentOwnerId: row.document_owner_id,
    targetUserId: row.target_user_id,
    targetUserEmail: row.target_user_email,
    details: parsedDetails,
    timestamp: row.timestamp,
  };
}

function auditRowDedupKey(row: AuditLogRow): string {
  let perm = '';
  try {
    const parsed = JSON.parse(row.details) as Record<string, unknown>;
    if (typeof parsed.permission === 'string') {
      perm = parsed.permission;
    }
  } catch {
    // ignore
  }
  return [
    row.actor_id,
    row.action,
    row.document_id ?? '',
    row.target_user_id ?? '',
    perm,
  ].join('|');
}

function deduplicateAuditRows(rows: AuditLogRow[]): AuditLogRow[] {
  const seen = new Set<string>();
  const unique: AuditLogRow[] = [];
  for (const row of rows) {
    const key = auditRowDedupKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(row);
  }
  return unique;
}

/**
 * Privacy-scoped audit trail builder:
 * - Always includes all events on documents owned by `ownerId` + `ownerId`'s own account events.
 * - Never reveals another user's login to anyone UNLESS that user actually accessed (viewed/downloaded)
 *   one of `ownerId`'s documents during that session — in which case ONLY `ownerId` sees that login
 *   time strictly bound to `ownerId`'s accessed document (never exposing any other owner's files).
 * - Deduplicates identical repeated events so there is zero duplicate clutter.
 */
async function buildOwnerScopedAuditRows(
  ownerId: string,
  options?: {
    documentId?: string;
    action?: string;
    search?: string;
    limit?: number;
  },
): Promise<AuditLogRow[]> {
  const store = getStore();
  const documentId = options?.documentId?.trim() || '';
  const baseRows = await store.listOwnerBaseAuditLogs(
    ownerId,
    documentId || undefined,
  );

  // Correlate session login time ONLY for recipients who actually accessed this owner's document(s)
  const linkedLoginRows: AuditLogRow[] = [];
  const seenLinkedLogins = new Set<string>();

  for (const row of baseRows) {
    if (
      row.actor_id === ownerId ||
      !row.document_id ||
      (row.action !== 'view' && row.action !== 'download')
    ) {
      continue;
    }

    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(row.details) as Record<string, unknown>;
    } catch {
      parsed = {};
    }

    const sessionId =
      typeof parsed.actorSessionId === 'string' ? parsed.actorSessionId : '';
    const linkKey = `${row.actor_id}|${row.document_id}|${sessionId || row.timestamp.slice(0, 10)}`;
    if (seenLinkedLogins.has(linkKey)) continue;
    seenLinkedLogins.add(linkKey);

    const matchedLogin =
      (sessionId
        ? await store.findActorLoginBySession(row.actor_id, sessionId)
        : null) ??
      (await store.findActorLatestLoginBefore(row.actor_id, row.timestamp));

    if (matchedLogin) {
      let loginDetails: Record<string, unknown> = {};
      try {
        loginDetails = JSON.parse(matchedLogin.details) as Record<string, unknown>;
      } catch {
        loginDetails = {};
      }
      linkedLoginRows.push({
        ...matchedLogin,
        id: `${matchedLogin.id}:${row.document_id}`,
        document_id: row.document_id,
        document_name: row.document_name,
        document_owner_id: ownerId,
        details: JSON.stringify({
          ...loginDetails,
          scopedForOwner: true,
          accessedDocumentId: row.document_id,
          accessedDocumentName: row.document_name,
          accessedAt: row.timestamp,
        }),
      });
    }
  }

  const combined = [...baseRows, ...linkedLoginRows].sort(
    (a, b) => b.seq - a.seq,
  );
  let result = deduplicateAuditRows(combined);

  const actionFilter = options?.action?.trim() || '';
  if (actionFilter && actionFilter !== 'all') {
    result = result.filter((r) => r.action === actionFilter);
  }

  const search = options?.search?.trim().toLowerCase() || '';
  if (search) {
    result = result.filter(
      (r) =>
        r.actor_email.toLowerCase().includes(search) ||
        r.actor_name.toLowerCase().includes(search) ||
        (r.document_name ?? '').toLowerCase().includes(search) ||
        (r.target_user_email ?? '').toLowerCase().includes(search) ||
        r.action.toLowerCase().includes(search),
    );
  }

  if (options?.limit && options.limit > 0) {
    result = result.slice(0, options.limit);
  }

  return result;
}

async function streamAuthorizedFile(
  req: AuthenticatedRequest,
  res: Response,
  doc: DocumentRow,
  mode: 'view' | 'download',
  hub: RealtimeEmitter,
  extraAuditDetails?: Record<string, unknown>,
): Promise<void> {
  const stream = await getStore().openFileStream(doc.storage_key);
  if (!stream) {
    res.status(404).json({error: 'Stored file payload not found'});
    return;
  }

  const actor = req.user!;
  const now = new Date().toISOString();
  await appendAuditLog({
    actorId: actor.id,
    actorEmail: actor.email,
    actorName: `${actor.roleId} (${actor.name})`,
    action: mode,
    documentId: doc.id,
    documentName: doc.original_name,
    documentOwnerId: doc.owner_id,
    details: {
      actorRoleId: actor.roleId,
      actorSessionId: req.sessionId ?? null,
      actorLoginAt: req.sessionCreatedAt ?? null,
      mimeType: doc.mime_type,
      sizeBytes: doc.size_bytes,
      ...extraAuditDetails,
    },
    timestamp: now,
  });

  // Notify ONLY the document owner in real time (never other users)
  hub.emitToUser(doc.owner_id, {
    type: 'audit:updated',
    documentId: doc.id,
    action: mode,
    timestamp: now,
  });
  hub.emitToUser(doc.owner_id, {
    type: 'documents:updated',
    documentId: doc.id,
    reason: 'activity',
    timestamp: now,
  });

  const safeName = sanitizeHeaderFilename(doc.original_name);
  applyNoCacheSecurityHeaders(res);

  if (mode === 'download') {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${safeName}"`,
    );
  } else {
    const safeMime = getSafeInlineMimeType(doc.mime_type);
    res.setHeader('Content-Type', safeMime);
    res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
  }

  res.setHeader('Content-Length', String(doc.size_bytes));
  stream.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({error: 'Failed to stream document'});
    } else {
      res.destroy();
    }
  });
  stream.pipe(res);
}

export function createApp(hub: RealtimeEmitter = noopRealtimeEmitter) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(cookieParser());
  app.use(express.json({limit: '1mb'}));

  app.use('/api', (_req, res, next) => {
    applyNoCacheSecurityHeaders(res);
    next();
  });

  // Lightweight health check (exposes no secrets)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      database: getStore().driver,
    });
  });

  // Serverless-compatible incremental realtime cursor polling (strictly user-scoped)
  app.get(
    '/api/realtime/events',
    requireAuth,
    asyncRoute(async (req, res) => {
      const store = getStore();
      const me = req.user!;
      const serverTime = new Date().toISOString();
      const isInit = req.query.init === '1' || req.query.init === 'true';

      if (isInit) {
        const latestSeq = await store.getLatestRealtimeSeqForUser(me.id);
        res.json({
          events: [],
          cursor: {seq: latestSeq, timestamp: serverTime},
          serverTime,
        });
        return;
      }

      const rawAfterSeq =
        typeof req.query.afterSeq === 'string' && req.query.afterSeq.trim() !== ''
          ? Number(req.query.afterSeq)
          : undefined;
      const afterSeq =
        typeof rawAfterSeq === 'number' &&
        Number.isFinite(rawAfterSeq) &&
        rawAfterSeq >= 0
          ? Math.floor(rawAfterSeq)
          : undefined;

      const since =
        typeof req.query.since === 'string' && req.query.since.trim()
          ? req.query.since.trim()
          : undefined;

      const rawLimit = Number(req.query.limit ?? 100);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(1, Math.floor(rawLimit)), 200)
        : 100;

      const rows = await store.listRealtimeEventsForUser(me.id, {
        afterSeq,
        since: afterSeq === undefined ? since : undefined,
        limit,
      });

      const events: Array<Record<string, unknown>> = [];
      let nextSeq = afterSeq ?? 0;
      let nextTimestamp = since ?? serverTime;

      for (const row of rows) {
        if (row.seq > nextSeq) nextSeq = row.seq;
        nextTimestamp = row.created_at;
        try {
          const parsed = JSON.parse(row.payload) as Record<string, unknown>;
          events.push({
            ...parsed,
            seq: row.seq,
            eventId: row.id,
          });
        } catch {
          // ignore malformed payload
        }
      }

      if (rows.length === 0 && afterSeq === undefined) {
        nextSeq = await store.getLatestRealtimeSeqForUser(me.id);
      }

      res.json({
        events,
        cursor: {seq: nextSeq, timestamp: nextTimestamp},
        serverTime,
      });
    }),
  );

  // =========================================================================
  // AUTH & ACCOUNT ROUTES (Stored in MongoDB / persistent store; 10 default accounts)
  // =========================================================================

  app.post(
    '/api/auth/signup',
    asyncRoute(async (req, res) => {
      const store = getStore();
      const rawName =
        typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const rawEmail =
        typeof req.body?.email === 'string'
          ? req.body.email.trim().toLowerCase()
          : '';
      const rawPassword =
        typeof req.body?.password === 'string' ? req.body.password : '';
      const requestedRoleId =
        typeof req.body?.roleId === 'string'
          ? req.body.roleId.trim().toLowerCase()
          : '';

      if (rawName.length < 2 || rawName.length > 80) {
        res.status(400).json({error: 'Name must be between 2 and 80 characters'});
        return;
      }
      if (!isValidEmail(rawEmail)) {
        res.status(400).json({error: 'Please enter a valid email address'});
        return;
      }
      const passwordError = validatePasswordPolicy(rawPassword);
      if (passwordError) {
        res.status(400).json({error: passwordError});
        return;
      }

      if (requestedRoleId) {
        const m = requestedRoleId.match(/^user-(\d+)$/);
        const num = m ? Number(m[1]) : 0;
        if (!m || num < 1 || num > 50) {
          res.status(400).json({
            error: 'User ID must be in the format user-1 to user-50.',
          });
          return;
        }
      }

      const existingEmail = await store.findUserByEmail(rawEmail);
      if (existingEmail) {
        res.status(409).json({error: 'An account with this email already exists'});
        return;
      }

      let assignedRoleId = requestedRoleId;
      if (assignedRoleId) {
        const taken = await store.findUserByRoleId(assignedRoleId);
        if (taken) {
          res.status(409).json({
            error: `User ID ${requestedRoleId} is already registered. Choose an available ID (user-11 to user-50).`,
          });
          return;
        }
      } else {
        const takenRoleIds = await store.listAllRoleIds();
        const takenSet = new Set(takenRoleIds.map((r) => r.toLowerCase()));
        for (let i = 1; i <= 50; i++) {
          const candidate = `user-${i}`;
          if (!takenSet.has(candidate)) {
            assignedRoleId = candidate;
            break;
          }
        }
        if (!assignedRoleId) {
          res.status(409).json({
            error: 'All 50 user slots (user-1 to user-50) are currently occupied.',
          });
          return;
        }
      }

      const passwordHash = hashPassword(rawPassword);
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      const userRow: UserRow = {
        id,
        role_id: assignedRoleId,
        name: rawName,
        email: rawEmail,
        password_hash: passwordHash,
        role: 'user',
        created_at: now,
      };

      try {
        await store.createUser(userRow);
      } catch (err: unknown) {
        if (isDuplicateKeyError(err)) {
          res
            .status(409)
            .json({error: 'An account with this email or User ID already exists'});
          return;
        }
        res.status(500).json({error: 'Unable to create account'});
        return;
      }

      const session = await createSession(id);
      await appendAuditLog({
        actorId: id,
        actorEmail: rawEmail,
        actorName: `${assignedRoleId} (${rawName})`,
        action: 'signup',
        details: {
          role: 'user',
          roleId: assignedRoleId,
          sessionId: session.sessionId,
        },
        timestamp: now,
      });

      setSessionCookie(req, res, session.rawToken);
      res.status(201).json({user: toSafeUser(userRow), sessionToken: session.rawToken});
    }),
  );

  app.post(
    '/api/auth/login',
    asyncRoute(async (req, res) => {
      const store = getStore();
      const rawIdentifier =
        typeof req.body?.identifier === 'string'
          ? req.body.identifier.trim().toLowerCase()
          : typeof req.body?.email === 'string'
            ? req.body.email.trim().toLowerCase()
            : '';
      const rawPassword =
        typeof req.body?.password === 'string' ? req.body.password : '';

      if (!rawIdentifier || !rawPassword) {
        res.status(400).json({error: 'User ID/email and password are required'});
        return;
      }

      const userRow = await store.findUserByEmailOrRoleId(rawIdentifier);
      const valid = verifyPassword(rawPassword, userRow?.password_hash ?? null);

      if (!userRow || !valid) {
        res.status(401).json({error: 'Invalid credentials'});
        return;
      }

      const session = await createSession(userRow.id);
      await appendAuditLog({
        actorId: userRow.id,
        actorEmail: userRow.email,
        actorName: `${userRow.role_id} (${userRow.name})`,
        action: 'login',
        details: {
          role: 'user',
          roleId: userRow.role_id,
          sessionId: session.sessionId,
        },
        timestamp: session.createdAt,
      });

      // Privacy rule: ONLY the logging-in user is notified of their own login — never other users
      hub.emitToUser(userRow.id, {
        type: 'audit:updated',
        action: 'login',
        timestamp: session.createdAt,
      });
      setSessionCookie(req, res, session.rawToken);
      res.json({user: toSafeUser(userRow), sessionToken: session.rawToken});
    }),
  );

  app.post(
    '/api/auth/logout',
    requireAuth,
    asyncRoute(async (req, res) => {
      const user = req.user!;
      const now = new Date().toISOString();
      if (req.sessionId) {
        await revokeSessionById(req.sessionId);
      }
      await appendAuditLog({
        actorId: user.id,
        actorEmail: user.email,
        actorName: `${user.roleId} (${user.name})`,
        action: 'logout',
        details: {roleId: user.roleId, sessionId: req.sessionId ?? null},
        timestamp: now,
      });
      if (req.sessionId) {
        hub.disconnectSession(user.id, req.sessionId);
      }
      clearSessionCookie(req, res);
      res.json({ok: true});
    }),
  );

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({user: req.user});
  });

  // Directory of other users for sharing uploaded documents
  app.get(
    '/api/users',
    requireAuth,
    asyncRoute(async (req, res) => {
      const me = req.user!;
      const rows = await getStore().listOtherUsers(me.id);
      rows.sort((a, b) => sortRoleIdsNaturally(a.role_id, b.role_id));

      res.json({
        users: rows.map((r) => ({
          id: r.id,
          roleId: r.role_id,
          name: r.name,
          email: r.email,
          createdAt: r.created_at,
        })),
      });
    }),
  );

  // =========================================================================
  // DOCUMENT UPLOAD & LISTING (Any user uploads; private by default; owner-only control)
  // =========================================================================

  app.post(
    '/api/documents',
    requireAuth,
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({error: 'File exceeds the 25 MB maximum size limit'});
            return;
          }
          res.status(400).json({error: err.message});
          return;
        }
        if (err) {
          res.status(400).json({error: 'File upload failed'});
          return;
        }
        next();
      });
    },
    asyncRoute(async (req, res) => {
      const store = getStore();
      const file = req.file;
      if (!file || !file.buffer) {
        res.status(400).json({error: 'No document file provided'});
        return;
      }

      const description =
        typeof req.body?.description === 'string'
          ? req.body.description.trim().slice(0, 400)
          : '';

      // Optional initial user grants submitted along with upload
      const initialGrants: Array<{userId: string; permission: SharePermission}> = [];
      if (
        typeof req.body?.initialGrants === 'string' &&
        req.body.initialGrants.trim()
      ) {
        try {
          const parsed = JSON.parse(req.body.initialGrants);
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              const targetId =
                typeof item?.userId === 'string'
                  ? item.userId
                  : typeof item?.employeeId === 'string'
                    ? item.employeeId
                    : '';
              if (targetId && isValidPermission(item?.permission)) {
                initialGrants.push({
                  userId: targetId,
                  permission: item.permission,
                });
              }
            }
          }
        } catch {
          res.status(400).json({error: 'Invalid initialGrants format'});
          return;
        }
      }

      const storageKey = `${crypto.randomUUID()}.bin`;
      let savedBlob = false;

      try {
        const owner = req.user!;
        const docId = crypto.randomUUID();
        const now = new Date().toISOString();
        const originalName = (file.originalname || 'untitled').slice(0, 240);
        const mimeType = file.mimetype || 'application/octet-stream';

        await store.saveFileBlob(storageKey, file.buffer, mimeType);
        savedBlob = true;

        const grantedRecipientIds: string[] = [];
        const grantedSummaries: Array<{
          id: string;
          recipientRoleId: string;
          recipientName: string;
          recipientEmail: string;
          permission: SharePermission;
        }> = [];

        await store.createDocument({
          id: docId,
          owner_id: owner.id,
          original_name: originalName,
          mime_type: mimeType,
          size_bytes: file.size,
          sha256_hash: '',
          storage_key: storageKey,
          description,
          created_at: now,
          deleted_at: null,
        });

        await appendAuditLog({
          actorId: owner.id,
          actorEmail: owner.email,
          actorName: `${owner.roleId} (${owner.name})`,
          action: 'upload',
          documentId: docId,
          documentName: originalName,
          documentOwnerId: owner.id,
          details: {
            actorRoleId: owner.roleId,
            sizeBytes: file.size,
            mimeType,
          },
          timestamp: now,
        });

        const seen = new Set<string>();
        for (const grant of initialGrants) {
          if (seen.has(grant.userId)) continue;
          seen.add(grant.userId);

          const targetUser = await store.findUserByIdOrRoleId(grant.userId);
          if (!targetUser || targetUser.id === owner.id) continue;

          const shareId = crypto.randomUUID();
          const shareToken = crypto.randomBytes(32).toString('hex');
          await store.createShare({
            id: shareId,
            document_id: docId,
            recipient_user_id: targetUser.id,
            granted_by_user_id: owner.id,
            permission: grant.permission,
            share_token: shareToken,
            created_at: now,
            updated_at: now,
            revoked_at: null,
          });

          await appendAuditLog({
            actorId: owner.id,
            actorEmail: owner.email,
            actorName: `${owner.roleId} (${owner.name})`,
            action: 'share',
            documentId: docId,
            documentName: originalName,
            documentOwnerId: owner.id,
            targetUserId: targetUser.id,
            targetUserEmail: `${targetUser.role_id} (${targetUser.email})`,
            details: {
              permission: grant.permission,
              shareId,
              targetRoleId: targetUser.role_id,
            },
            timestamp: now,
          });

          grantedRecipientIds.push(targetUser.id);
          grantedSummaries.push({
            id: shareId,
            recipientRoleId: targetUser.role_id,
            recipientName: targetUser.name,
            recipientEmail: targetUser.email,
            permission: grant.permission,
          });
        }

        hub.emitToUsers([owner.id, ...grantedRecipientIds], {
          type: 'documents:updated',
          documentId: docId,
          reason: 'upload',
          timestamp: now,
        });
        hub.emitToUser(owner.id, {
          type: 'audit:updated',
          documentId: docId,
          action: 'upload',
          timestamp: now,
        });

        res.status(201).json({
          document: {
            id: docId,
            ownerId: owner.id,
            ownerRoleId: owner.roleId,
            ownerName: owner.name,
            ownerEmail: owner.email,
            originalName,
            mimeType,
            sizeBytes: file.size,
            description,
            createdAt: now,
            activeShareCount: grantedSummaries.length,
            activeShares: grantedSummaries,
            activityCount: 1 + grantedSummaries.length,
            accessLevel: 'owner',
          },
        });
      } catch {
        if (savedBlob) {
          await store.deleteFileBlob(storageKey).catch(() => {});
        }
        res.status(500).json({error: 'Failed to store uploaded document'});
      }
    }),
  );

  // Documents owned (uploaded) by the logged-in user
  app.get(
    '/api/documents/owned',
    requireAuth,
    asyncRoute(async (req, res) => {
      const store = getStore();
      const me = req.user!;
      const rows = await store.listOwnedDocuments(me.id);

      const documents = await Promise.all(
        rows.map(async (d) => {
          const shareRows = await store.listActiveSharesForDocument(d.id);
          const activeShares = shareRows
            .sort((a, b) => sortRoleIdsNaturally(a.role_id, b.role_id))
            .map((s) => ({
              id: s.id,
              recipientRoleId: s.role_id,
              recipientName: s.name,
              recipientEmail: s.email,
              permission: s.permission,
            }));

          const uniqueActivityCount = (
            await buildOwnerScopedAuditRows(me.id, {documentId: d.id})
          ).length;

          return {
            id: d.id,
            ownerId: d.owner_id,
            ownerRoleId: d.owner_role_id,
            ownerName: d.owner_name,
            ownerEmail: d.owner_email,
            originalName: d.original_name,
            mimeType: d.mime_type,
            sizeBytes: d.size_bytes,
            description: d.description,
            createdAt: d.created_at,
            activeShareCount: activeShares.length,
            activeShares,
            activityCount: uniqueActivityCount,
            accessLevel: 'owner' as const,
          };
        }),
      );

      res.json({documents});
    }),
  );

  // Shared documents list (strictly active shares for logged-in user)
  app.get(
    '/api/documents/shared',
    requireAuth,
    asyncRoute(async (req, res) => {
      const user = req.user!;
      const rows = await getStore().listSharedDocumentsForUser(user.id);

      res.json({
        documents: rows.map((d) => ({
          id: d.id,
          ownerId: d.owner_id,
          ownerRoleId: d.owner_role_id,
          ownerName: d.owner_name,
          ownerEmail: d.owner_email,
          originalName: d.original_name,
          mimeType: d.mime_type,
          sizeBytes: d.size_bytes,
          description: d.description,
          createdAt: d.created_at,
          shareId: d.share_id,
          shareToken: d.share_token,
          sharedAt: d.shared_at,
          shareUpdatedAt: d.share_updated_at,
          accessLevel: d.share_permission,
        })),
      });
    }),
  );

  // =========================================================================
  // DOCUMENT ACCESS, VIEW, DOWNLOAD & DELETE (G1, G2, G3, G4)
  // =========================================================================

  app.get(
    '/api/documents/:id',
    requireAuth,
    asyncRoute(async (req, res) => {
      const docId = String(req.params.id ?? '');
      const auth = await authorizeDocumentAccess(req.user!, docId, 'view');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }

      const owner = await getStore().findUserById(auth.document.owner_id);

      res.json({
        document: {
          id: auth.document.id,
          ownerId: auth.document.owner_id,
          ownerRoleId: owner?.role_id ?? 'user-1',
          ownerName: owner?.name ?? 'Owner',
          ownerEmail: owner?.email ?? '',
          originalName: auth.document.original_name,
          mimeType: auth.document.mime_type,
          sizeBytes: auth.document.size_bytes,
          description: auth.document.description,
          createdAt: auth.document.created_at,
          accessLevel: auth.accessLevel,
          shareToken: auth.share?.share_token ?? null,
        },
      });
    }),
  );

  app.get(
    '/api/documents/:id/view',
    requireAuth,
    asyncRoute(async (req, res) => {
      const docId = String(req.params.id ?? '');
      const auth = await authorizeDocumentAccess(req.user!, docId, 'view');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }
      await streamAuthorizedFile(req, res, auth.document, 'view', hub, {
        accessLevel: auth.accessLevel,
        via: 'document_id',
      });
    }),
  );

  app.get(
    '/api/documents/:id/download',
    requireAuth,
    asyncRoute(async (req, res) => {
      const docId = String(req.params.id ?? '');
      const auth = await authorizeDocumentAccess(req.user!, docId, 'download');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }
      await streamAuthorizedFile(req, res, auth.document, 'download', hub, {
        accessLevel: auth.accessLevel,
        via: 'document_id',
      });
    }),
  );

  app.delete(
    '/api/documents/:id',
    requireAuth,
    asyncRoute(async (req, res) => {
      const docId = String(req.params.id ?? '');
      const auth = await authorizeDocumentAccess(req.user!, docId, 'manage');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }

      const owner = req.user!;
      const doc = auth.document;
      const now = new Date().toISOString();

      const activeRecipientIds = await getStore().softDeleteDocument(doc.id, now);
      await appendAuditLog({
        actorId: owner.id,
        actorEmail: owner.email,
        actorName: `${owner.roleId} (${owner.name})`,
        action: 'delete',
        documentId: doc.id,
        documentName: doc.original_name,
        documentOwnerId: doc.owner_id,
        details: {deletedByRoleId: owner.roleId},
        timestamp: now,
      });

      hub.emitToUsers([owner.id, ...activeRecipientIds], {
        type: 'documents:updated',
        documentId: doc.id,
        revokedDocumentId: doc.id,
        reason: 'delete',
        timestamp: now,
      });
      hub.emitToUser(owner.id, {
        type: 'audit:updated',
        documentId: doc.id,
        action: 'delete',
        timestamp: now,
      });

      await getStore().deleteFileBlob(doc.storage_key).catch(() => {});

      res.json({deleted: true, documentId: doc.id});
    }),
  );

  // =========================================================================
  // OWNER-ONLY SHARING & IMMEDIATE REVOCATION ROUTES (G2, G3, G4)
  // =========================================================================

  app.get(
    '/api/documents/:id/shares',
    requireAuth,
    asyncRoute(async (req, res) => {
      const docId = String(req.params.id ?? '');
      const auth = await authorizeDocumentAccess(req.user!, docId, 'manage');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }

      const rows = await getStore().listAllSharesForDocument(docId);

      res.json({
        shares: rows.map((s) => ({
          id: s.id,
          documentId: s.document_id,
          recipientUserId: s.recipient_user_id,
          recipientRoleId: s.recipient_role_id,
          recipientName: s.recipient_name,
          recipientEmail: s.recipient_email,
          grantedByRoleId: s.granted_by_role_id,
          grantedByName: s.granted_by_name,
          grantedByEmail: s.granted_by_email,
          permission: s.permission,
          shareToken: s.share_token,
          createdAt: s.created_at,
          updatedAt: s.updated_at,
          revokedAt: s.revoked_at,
          active: s.revoked_at === null,
        })),
      });
    }),
  );

  app.post(
    '/api/documents/:id/shares',
    requireAuth,
    asyncRoute(async (req, res) => {
      const store = getStore();
      const docId = String(req.params.id ?? '');
      const auth = await authorizeDocumentAccess(req.user!, docId, 'manage');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }

      const userIdOrEmail =
        typeof req.body?.userId === 'string' && req.body.userId.trim()
          ? req.body.userId.trim()
          : typeof req.body?.employeeId === 'string' && req.body.employeeId.trim()
            ? req.body.employeeId.trim()
            : typeof req.body?.email === 'string'
              ? req.body.email.trim().toLowerCase()
              : '';
      const permission = req.body?.permission;

      if (!userIdOrEmail) {
        res.status(400).json({error: 'Select a target user'});
        return;
      }
      if (!isValidPermission(permission)) {
        res
          .status(400)
          .json({error: 'Permission must be either "view" (Read) or "download"'});
        return;
      }

      const recipient = await store.findUserByIdOrRoleIdOrEmail(userIdOrEmail);
      if (!recipient) {
        res
          .status(404)
          .json({error: 'No user account found matching that ID or email'});
        return;
      }

      const owner = req.user!;
      if (recipient.id === owner.id) {
        res
          .status(400)
          .json({error: 'You already own this document and have full access'});
        return;
      }

      const existingActive = await store.findActiveShare(docId, recipient.id);
      if (existingActive) {
        res.status(409).json({
          error: `${recipient.role_id} already has active access. Update their permission or revoke first.`,
        });
        return;
      }

      const shareId = crypto.randomUUID();
      const shareToken = crypto.randomBytes(32).toString('hex');
      const now = new Date().toISOString();

      try {
        await store.createShare({
          id: shareId,
          document_id: docId,
          recipient_user_id: recipient.id,
          granted_by_user_id: owner.id,
          permission,
          share_token: shareToken,
          created_at: now,
          updated_at: now,
          revoked_at: null,
        });
      } catch (err: unknown) {
        if (isDuplicateKeyError(err)) {
          res.status(409).json({
            error: `${recipient.role_id} already has active access.`,
          });
          return;
        }
        throw err;
      }

      await appendAuditLog({
        actorId: owner.id,
        actorEmail: owner.email,
        actorName: `${owner.roleId} (${owner.name})`,
        action: 'share',
        documentId: auth.document.id,
        documentName: auth.document.original_name,
        documentOwnerId: auth.document.owner_id,
        targetUserId: recipient.id,
        targetUserEmail: `${recipient.role_id} (${recipient.email})`,
        details: {
          permission,
          shareId,
          targetRoleId: recipient.role_id,
        },
        timestamp: now,
      });

      hub.emitToUsers([owner.id, recipient.id], {
        type: 'documents:updated',
        documentId: docId,
        reason: 'share',
        timestamp: now,
      });
      hub.emitToUser(owner.id, {
        type: 'audit:updated',
        documentId: docId,
        action: 'share',
        timestamp: now,
      });

      res.status(201).json({
        share: {
          id: shareId,
          documentId: docId,
          recipientUserId: recipient.id,
          recipientRoleId: recipient.role_id,
          recipientName: recipient.name,
          recipientEmail: recipient.email,
          grantedByRoleId: owner.roleId,
          grantedByName: owner.name,
          grantedByEmail: owner.email,
          permission,
          shareToken,
          createdAt: now,
          updatedAt: now,
          revokedAt: null,
          active: true,
        },
      });
    }),
  );

  app.patch(
    '/api/documents/:id/shares/:shareId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const store = getStore();
      const docId = String(req.params.id ?? '');
      const shareId = String(req.params.shareId ?? '');
      const auth = await authorizeDocumentAccess(req.user!, docId, 'manage');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }

      const permission = req.body?.permission;
      if (!isValidPermission(permission)) {
        res
          .status(400)
          .json({error: 'Permission must be either "view" or "download"'});
        return;
      }

      const share = await store.findShareByIdAndDoc(shareId, docId, true);
      if (!share) {
        res.status(404).json({error: 'Active share record not found'});
        return;
      }

      if (share.permission === permission) {
        res.json({
          share: {
            id: share.id,
            documentId: share.document_id,
            recipientUserId: share.recipient_user_id,
            recipientRoleId: share.recipient_role_id,
            recipientName: share.recipient_name,
            recipientEmail: share.recipient_email,
            permission: share.permission,
            shareToken: share.share_token,
            createdAt: share.created_at,
            updatedAt: share.updated_at,
            revokedAt: null,
            active: true,
          },
        });
        return;
      }

      const owner = req.user!;
      const now = new Date().toISOString();

      await store.updateSharePermission(share.id, permission, now);
      await appendAuditLog({
        actorId: owner.id,
        actorEmail: owner.email,
        actorName: `${owner.roleId} (${owner.name})`,
        action: 'permission_change',
        documentId: auth.document.id,
        documentName: auth.document.original_name,
        documentOwnerId: auth.document.owner_id,
        targetUserId: share.recipient_user_id,
        targetUserEmail: `${share.recipient_role_id} (${share.recipient_email})`,
        details: {
          shareId: share.id,
          targetRoleId: share.recipient_role_id,
          previousPermission: share.permission,
          permission,
        },
        timestamp: now,
      });

      hub.emitToUsers([owner.id, share.recipient_user_id], {
        type: 'documents:updated',
        documentId: docId,
        reason: 'permission_change',
        timestamp: now,
      });
      hub.emitToUser(owner.id, {
        type: 'audit:updated',
        documentId: docId,
        action: 'permission_change',
        timestamp: now,
      });

      res.json({
        share: {
          id: share.id,
          documentId: share.document_id,
          recipientUserId: share.recipient_user_id,
          recipientRoleId: share.recipient_role_id,
          recipientName: share.recipient_name,
          recipientEmail: share.recipient_email,
          permission,
          shareToken: share.share_token,
          createdAt: share.created_at,
          updatedAt: now,
          revokedAt: null,
          active: true,
        },
      });
    }),
  );

  const handleRevokeShare = asyncRoute(async (req, res) => {
    const store = getStore();
    const docId = String(req.params.id ?? '');
    const shareId = String(req.params.shareId ?? '');
    const auth = await authorizeDocumentAccess(req.user!, docId, 'manage');
    if (!auth.allowed) {
      res.status(auth.status).json({error: auth.reason});
      return;
    }

    const share = await store.findShareByIdAndDoc(shareId, docId, false);
    if (!share) {
      res.status(404).json({error: 'Share record not found'});
      return;
    }

    if (share.revoked_at !== null) {
      res.status(409).json({error: 'Access has already been revoked'});
      return;
    }

    const owner = req.user!;
    const now = new Date().toISOString();

    await store.revokeShare(share.id, now);
    await appendAuditLog({
      actorId: owner.id,
      actorEmail: owner.email,
      actorName: `${owner.roleId} (${owner.name})`,
      action: 'revoke',
      documentId: auth.document.id,
      documentName: auth.document.original_name,
      documentOwnerId: auth.document.owner_id,
      targetUserId: share.recipient_user_id,
      targetUserEmail: `${share.recipient_role_id} (${share.recipient_email})`,
      details: {
        shareId: share.id,
        targetRoleId: share.recipient_role_id,
        revokedPermission: share.permission,
      },
      timestamp: now,
    });

    hub.emitToUsers([owner.id, share.recipient_user_id], {
      type: 'documents:updated',
      documentId: docId,
      revokedDocumentId: docId,
      reason: 'revoke',
      timestamp: now,
    });
    hub.emitToUser(owner.id, {
      type: 'audit:updated',
      documentId: docId,
      action: 'revoke',
      timestamp: now,
    });

    res.json({revoked: true, shareId: share.id, revokedAt: now});
  });

  app.delete('/api/documents/:id/shares/:shareId', requireAuth, handleRevokeShare);
  app.post('/api/documents/:id/shares/:shareId/revoke', requireAuth, handleRevokeShare);

  // =========================================================================
  // DIRECT SHARE-TOKEN ACCESS ROUTES (G1, G2, G3)
  // =========================================================================

  app.get(
    '/api/shared/:token',
    requireAuth,
    asyncRoute(async (req, res) => {
      const token = String(req.params.token ?? '');
      const auth = await authorizeShareTokenAccess(req.user!, token, 'view');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }

      const owner = await getStore().findUserById(auth.document.owner_id);

      res.json({
        document: {
          id: auth.document.id,
          ownerId: auth.document.owner_id,
          ownerRoleId: owner?.role_id ?? 'user-1',
          ownerName: owner?.name ?? 'Owner',
          ownerEmail: owner?.email ?? '',
          originalName: auth.document.original_name,
          mimeType: auth.document.mime_type,
          sizeBytes: auth.document.size_bytes,
          description: auth.document.description,
          createdAt: auth.document.created_at,
          accessLevel: auth.accessLevel,
          shareToken: token,
        },
      });
    }),
  );

  app.get(
    '/api/shared/:token/view',
    requireAuth,
    asyncRoute(async (req, res) => {
      const token = String(req.params.token ?? '');
      const auth = await authorizeShareTokenAccess(req.user!, token, 'view');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }
      await streamAuthorizedFile(req, res, auth.document, 'view', hub, {
        accessLevel: auth.accessLevel,
        via: 'share_token',
      });
    }),
  );

  app.get(
    '/api/shared/:token/download',
    requireAuth,
    asyncRoute(async (req, res) => {
      const token = String(req.params.token ?? '');
      const auth = await authorizeShareTokenAccess(req.user!, token, 'download');
      if (!auth.allowed) {
        res.status(auth.status).json({error: auth.reason});
        return;
      }
      await streamAuthorizedFile(req, res, auth.document, 'download', hub, {
        accessLevel: auth.accessLevel,
        via: 'share_token',
      });
    }),
  );

  // =========================================================================
  // APPEND-ONLY PRIVACY-SCOPED AUDIT TRAIL & OWNER PER-FILE ACTIVITY (G5)
  // =========================================================================

  app.get(
    '/api/audit',
    requireAuth,
    asyncRoute(async (req, res) => {
      const me = req.user!;
      const actionFilter =
        typeof req.query.action === 'string' ? req.query.action.trim() : '';
      const documentIdFilter =
        typeof req.query.documentId === 'string'
          ? req.query.documentId.trim()
          : '';
      const search =
        typeof req.query.search === 'string'
          ? req.query.search.trim().toLowerCase()
          : '';
      const rawLimit = Number(req.query.limit ?? 300);
      const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(1, Math.floor(rawLimit)), 500)
        : 300;

      const entries = await buildOwnerScopedAuditRows(me.id, {
        documentId: documentIdFilter || undefined,
        action: actionFilter || undefined,
        search: search || undefined,
        limit,
      });

      res.json({
        entries: entries.map(serializeAuditRow),
        scope: 'owner',
      });
    }),
  );

  // Owner-only per-file Activity endpoint (G4, G5)
  app.get(
    '/api/documents/:id/audit',
    requireAuth,
    asyncRoute(async (req, res) => {
      const docId = String(req.params.id ?? '');
      const doc = await getStore().findDocumentAnyById(docId);

      if (!doc) {
        res.status(404).json({error: 'Document not found'});
        return;
      }

      if (doc.owner_id !== req.user!.id) {
        res.status(403).json({
          error:
            'Access denied: only the user who uploaded this document can inspect its activity log',
        });
        return;
      }

      const entries = await buildOwnerScopedAuditRows(req.user!.id, {
        documentId: docId,
      });

      res.json({
        documentId: doc.id,
        documentName: doc.original_name,
        entries: entries.map(serializeAuditRow),
      });
    }),
  );

  const rejectAuditMutation = (_req: Request, res: Response) => {
    res.status(405).json({
      error: 'Audit trail is strictly append-only and cannot be edited or deleted',
    });
  };
  app.put('/api/audit', rejectAuditMutation);
  app.patch('/api/audit', rejectAuditMutation);
  app.delete('/api/audit', rejectAuditMutation);
  app.put('/api/audit/:entryId', rejectAuditMutation);
  app.patch('/api/audit/:entryId', rejectAuditMutation);
  app.delete('/api/audit/:entryId', rejectAuditMutation);
  app.put('/api/documents/:id/audit', rejectAuditMutation);
  app.patch('/api/documents/:id/audit', rejectAuditMutation);
  app.delete('/api/documents/:id/audit', rejectAuditMutation);

  // =========================================================================
  // VAULT CHAT & ACCESS REQUESTS (User <-> User)
  // =========================================================================

  app.get(
    '/api/messages/contacts',
    requireAuth,
    asyncRoute(async (req, res) => {
      const store = getStore();
      const me = req.user!;
      const rows = await store.listOtherUsers(me.id);
      rows.sort((a, b) => sortRoleIdsNaturally(a.role_id, b.role_id));

      const contacts = await Promise.all(
        rows.map(async (u) => {
          const last = await store.getLastMessageBetween(me.id, u.id);
          return {
            id: u.id,
            roleId: u.role_id,
            name: u.name,
            email: u.email,
            role: u.role,
            lastMessage: last?.body ?? null,
            lastMessageAt: last?.created_at ?? null,
          };
        }),
      );

      res.json({contacts});
    }),
  );

  app.get(
    '/api/messages/:peerId',
    requireAuth,
    asyncRoute(async (req, res) => {
      const store = getStore();
      const me = req.user!;
      const peerId = String(req.params.peerId ?? '');

      const peer = await store.findUserById(peerId);
      if (!peer) {
        res.status(404).json({error: 'Recipient not found'});
        return;
      }

      const rows = await store.listMessagesBetween(me.id, peer.id, 200);

      res.json({
        messages: rows.map((m) => ({
          id: m.id,
          senderId: m.sender_id,
          senderRoleId: m.sender_role_id,
          senderName: m.sender_name,
          recipientId: m.recipient_id,
          documentId: m.document_id,
          body: m.body,
          createdAt: m.created_at,
        })),
      });
    }),
  );

  app.post(
    '/api/messages',
    requireAuth,
    asyncRoute(async (req, res) => {
      const store = getStore();
      const me = req.user!;
      const recipientId =
        typeof req.body?.recipientId === 'string'
          ? req.body.recipientId.trim()
          : '';
      const body =
        typeof req.body?.body === 'string'
          ? req.body.body.trim().slice(0, 1000)
          : '';
      const documentId =
        typeof req.body?.documentId === 'string' && req.body.documentId.trim()
          ? req.body.documentId.trim()
          : null;

      if (!recipientId || !body) {
        res.status(400).json({error: 'Recipient and message text are required'});
        return;
      }

      const recipient = await store.findUserByIdOrRoleId(recipientId);
      if (!recipient) {
        res.status(404).json({error: 'Recipient not found'});
        return;
      }
      if (recipient.id === me.id) {
        res.status(400).json({error: 'Cannot send a message to yourself'});
        return;
      }

      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      await store.createChatMessage({
        id,
        sender_id: me.id,
        recipient_id: recipient.id,
        document_id: documentId,
        body,
        created_at: now,
      });

      const message = {
        id,
        senderId: me.id,
        senderRoleId: me.roleId,
        senderName: me.name,
        recipientId: recipient.id,
        documentId,
        body,
        createdAt: now,
      };

      // Push message in real time ONLY to sender and recipient
      hub.emitToUsers([me.id, recipient.id], {
        type: 'chat:message',
        message,
      });

      res.status(201).json({message});
    }),
  );

  app.use('/api', (_req, res) => {
    res.status(404).json({error: 'API endpoint not found'});
  });

  return app;
}
