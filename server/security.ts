import crypto from 'crypto';
import type {NextFunction, Request, Response} from 'express';
import {
  getStore,
  type DocumentRow,
  type SafeUser,
  type SharePermission,
  type ShareRow,
  type UserRow,
} from './db.ts';

export const SESSION_COOKIE_NAME = 'tv_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const DUMMY_SALT = '00000000000000000000000000000000';

export interface AuthenticatedRequest extends Request {
  user?: SafeUser;
  sessionId?: string;
  sessionCreatedAt?: string;
  authMethod?: 'bearer' | 'cookie';
}

export function toSafeUser(row: UserRow): SafeUser {
  return {
    id: row.id,
    roleId: row.role_id,
    name: row.name,
    email: row.email,
    role: row.role,
    createdAt: row.created_at,
  };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .scryptSync(password, salt, 64, {N: 16384, r: 8, p: 1})
    .toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string | null): boolean {
  if (!stored || !stored.includes(':')) {
    crypto.scryptSync(password, DUMMY_SALT, 64, {N: 16384, r: 8, p: 1});
    return false;
  }
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) {
    return false;
  }
  const derived = crypto.scryptSync(password, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) {
    return false;
  }
  return crypto.timingSafeEqual(derived, expected);
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export async function createSession(userId: string): Promise<{
  sessionId: string;
  rawToken: string;
  createdAt: string;
  expiresAt: string;
}> {
  const sessionId = crypto.randomUUID();
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();
  const createdAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  await getStore().createSessionRecord({
    id: sessionId,
    token_hash: tokenHash,
    user_id: userId,
    created_at: createdAt,
    expires_at: expiresAt,
    revoked_at: null,
  });

  return {sessionId, rawToken, createdAt, expiresAt};
}

export async function revokeSessionById(sessionId: string): Promise<void> {
  await getStore().revokeSession(sessionId, new Date().toISOString());
}

export function isHttpsRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim() === 'https';
  }
  return req.secure;
}

export function setSessionCookie(
  req: Request,
  res: Response,
  rawToken: string,
): void {
  const secure = isHttpsRequest(req);
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const parts = [
    `${SESSION_COOKIE_NAME}=${rawToken}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (secure) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function parseCookieHeader(
  cookieHeader: string | undefined,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export function extractAuthToken(req: Request): {
  token: string | null;
  method: 'bearer' | 'cookie' | null;
} {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token.length >= 32) {
      return {token, method: 'bearer'};
    }
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.length >= 32) {
    return {token: cookieToken, method: 'cookie'};
  }
  return {token: null, method: null};
}

export async function authenticateSessionToken(rawToken: string): Promise<{
  user: SafeUser;
  sessionId: string;
  sessionCreatedAt: string;
} | null> {
  if (!rawToken || rawToken.length < 32) return null;
  const tokenHash = hashSessionToken(rawToken);
  const row = await getStore().findActiveSessionWithUser(tokenHash);

  if (!row) return null;

  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await revokeSessionById(row.session_id);
    return null;
  }

  return {
    user: toSafeUser(row),
    sessionId: row.session_id,
    sessionCreatedAt: row.session_created_at,
  };
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    const {token, method} = extractAuthToken(req);
    if (!token || !method) {
      res.status(401).json({error: 'Authentication required'});
      return;
    }

    const sessionAuth = await authenticateSessionToken(token);
    if (!sessionAuth) {
      res.status(401).json({error: 'Invalid or expired session'});
      return;
    }

    const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(
      req.method.toUpperCase(),
    );
    if (isMutation && method === 'cookie') {
      const customHeader = req.headers['x-requested-with'];
      const origin = req.headers.origin;
      const host =
        (typeof req.headers['x-forwarded-host'] === 'string'
          ? req.headers['x-forwarded-host'].split(',')[0].trim()
          : req.headers.host) ?? '';

      if (!customHeader && typeof origin === 'string') {
        try {
          const originHost = new URL(origin).host;
          if (originHost !== host) {
            res.status(403).json({error: 'Cross-origin request blocked'});
            return;
          }
        } catch {
          res.status(403).json({error: 'Invalid request origin'});
          return;
        }
      }
    }

    req.user = sessionAuth.user;
    req.sessionId = sessionAuth.sessionId;
    req.sessionCreatedAt = sessionAuth.sessionCreatedAt;
    req.authMethod = method;
    next();
  } catch {
    res.status(500).json({error: 'Authentication verification failed'});
  }
}

export type AccessMode = 'view' | 'download' | 'manage';
export type EffectiveAccessLevel = 'owner' | SharePermission;

export type AuthorizationResult =
  | {
      allowed: true;
      document: DocumentRow;
      accessLevel: EffectiveAccessLevel;
      share: ShareRow | null;
    }
  | {
      allowed: false;
      status: 403 | 404;
      reason: string;
    };

/**
 * Server-side authorization gate (G1, G2, G3, G4).
 * Strictly enforces owner-only management/sharing/activity and live per-user share permissions.
 */
export async function authorizeDocumentAccess(
  user: SafeUser,
  documentId: string,
  mode: AccessMode,
): Promise<AuthorizationResult> {
  const store = getStore();
  const doc = await store.findActiveDocumentById(documentId);
  if (!doc) {
    return {
      allowed: false,
      status: 404,
      reason: 'Document not found or no longer available',
    };
  }

  // The user who uploaded the document has full owner authority
  if (doc.owner_id === user.id) {
    return {allowed: true, document: doc, accessLevel: 'owner', share: null};
  }

  // Only the uploading owner can share, change permissions, revoke, view activity, or delete (G4)
  if (mode === 'manage') {
    return {
      allowed: false,
      status: 403,
      reason:
        'Access denied: only the user who uploaded this document can grant access, revoke permissions, delete it, or view its activity',
    };
  }

  // Other users require a live, non-revoked share (G1, G2)
  const share = await store.findActiveShare(doc.id, user.id);
  if (!share) {
    return {
      allowed: false,
      status: 403,
      reason: 'Access denied: this document has not been shared with your account',
    };
  }

  // Enforce Read/View vs Download strictly server-side (G3)
  if (mode === 'download' && share.permission !== 'download') {
    return {
      allowed: false,
      status: 403,
      reason:
        'Access denied: your permission is Read / View only and does not permit downloading',
    };
  }

  return {
    allowed: true,
    document: doc,
    accessLevel: share.permission,
    share,
  };
}

export async function authorizeShareTokenAccess(
  user: SafeUser,
  shareToken: string,
  mode: 'view' | 'download',
): Promise<AuthorizationResult> {
  if (!shareToken || !/^[a-f0-9]{64}$/i.test(shareToken)) {
    return {allowed: false, status: 404, reason: 'Invalid share link'};
  }

  const store = getStore();
  const share = await store.findShareByToken(shareToken);
  if (!share) {
    return {allowed: false, status: 404, reason: 'Share link not found'};
  }

  if (share.revoked_at !== null) {
    return {
      allowed: false,
      status: 403,
      reason: 'Access revoked: this share link has been invalidated by the document owner',
    };
  }

  const doc = await store.findActiveDocumentById(share.document_id);
  if (!doc) {
    return {
      allowed: false,
      status: 404,
      reason: 'Document is no longer available',
    };
  }

  if (doc.owner_id === user.id) {
    return {allowed: true, document: doc, accessLevel: 'owner', share};
  }

  if (share.recipient_user_id !== user.id) {
    return {
      allowed: false,
      status: 403,
      reason: 'Access denied: this share link was not granted to your account',
    };
  }

  if (mode === 'download' && share.permission !== 'download') {
    return {
      allowed: false,
      status: 403,
      reason:
        'Access denied: this share link grants Read / View access only and does not permit downloading',
    };
  }

  return {
    allowed: true,
    document: doc,
    accessLevel: share.permission,
    share,
  };
}

export function sanitizeHeaderFilename(filename: string): string {
  const cleaned = filename
    .replace(/[\r\n\0"\\/;]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 0 ? cleaned.slice(0, 180) : 'document';
}

const SAFE_INLINE_MIME_TYPES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

export function getSafeInlineMimeType(mimeType: string): string {
  const base = mimeType.split(';')[0].trim().toLowerCase();
  if (SAFE_INLINE_MIME_TYPES.has(base)) {
    return base;
  }
  if (
    base.startsWith('text/') ||
    base.includes('xml') ||
    base.includes('javascript') ||
    base.includes('json')
  ) {
    return 'text/plain; charset=utf-8';
  }
  return 'application/octet-stream';
}

export function applyNoCacheSecurityHeaders(res: Response): void {
  res.setHeader(
    'Cache-Control',
    'no-store, no-cache, must-revalidate, private, max-age=0',
  );
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

export function isValidPermission(value: unknown): value is SharePermission {
  return value === 'view' || value === 'download';
}

export function validatePasswordPolicy(password: string): string | null {
  if (password.length < 8 || password.length > 32) {
    return 'Password must be between 8 and 32 characters';
  }
  if (!/[a-z]/.test(password)) {
    return 'Password must include at least one lowercase letter';
  }
  if (!/[A-Z]/.test(password)) {
    return 'Password must include at least one uppercase letter';
  }
  if (!/[0-9]/.test(password)) {
    return 'Password must include at least one number';
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return 'Password must include at least one symbol';
  }
  return null;
}
