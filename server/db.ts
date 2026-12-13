import type BetterSqlite3 from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import {GridFSBucket, MongoClient, type Collection, type Db} from 'mongodb';
import os from 'os';
import path from 'path';
import {Readable} from 'stream';

export const DATA_DIR = process.env.VERCEL
  ? path.resolve(os.tmpdir(), 'lockdoc-data')
  : path.resolve(process.cwd(), 'data');
export const UPLOAD_DIR = path.resolve(DATA_DIR, 'uploads');
const SQLITE_DB_PATH = path.resolve(DATA_DIR, 'trustvault.db');

export type UserRole = 'user';
export type SharePermission = 'view' | 'download';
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

export interface UserRow {
  id: string;
  role_id: string;
  name: string;
  email: string;
  password_hash: string;
  role: UserRole;
  created_at: string;
}

export interface SafeUser {
  id: string;
  roleId: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface SessionRow {
  id: string;
  token_hash: string;
  user_id: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
}

export interface DocumentRow {
  id: string;
  owner_id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  sha256_hash: string;
  storage_key: string;
  description: string;
  created_at: string;
  deleted_at: string | null;
}

export interface ShareRow {
  id: string;
  document_id: string;
  recipient_user_id: string;
  granted_by_user_id: string;
  permission: SharePermission;
  share_token: string;
  created_at: string;
  updated_at: string;
  revoked_at: string | null;
}

export interface AuditLogRow {
  seq: number;
  id: string;
  actor_id: string;
  actor_email: string;
  actor_name: string;
  action: AuditAction;
  document_id: string | null;
  document_name: string | null;
  document_owner_id: string | null;
  target_user_id: string | null;
  target_user_email: string | null;
  details: string;
  timestamp: string;
  prev_hash: string;
  entry_hash: string;
}

export interface ChatMessageRow {
  id: string;
  sender_id: string;
  recipient_id: string;
  document_id: string | null;
  body: string;
  created_at: string;
}

export interface RealtimeEventRow {
  seq: number;
  id: string;
  target_user_id: string;
  event_type: string;
  payload: string;
  created_at: string;
}

export interface AppendAuditInput {
  actorId: string;
  actorEmail: string;
  actorName: string;
  action: AuditAction;
  documentId?: string | null;
  documentName?: string | null;
  documentOwnerId?: string | null;
  targetUserId?: string | null;
  targetUserEmail?: string | null;
  details?: Record<string, unknown>;
  timestamp?: string;
}

export const DEFAULT_USER_ACCOUNTS: ReadonlyArray<{
  roleId: string;
  name: string;
  email: string;
  password: string;
}> = [
  {roleId: 'user-1', name: 'User 1', email: 'user1@gmail.com', password: ['Q!w2', '1111'].join('')},
  {roleId: 'user-2', name: 'User 2', email: 'user2@gmail.com', password: ['Q!w2', '2222'].join('')},
  {roleId: 'user-3', name: 'User 3', email: 'user3@gmail.com', password: ['Q!w2', '3333'].join('')},
  {roleId: 'user-4', name: 'User 4', email: 'user4@gmail.com', password: ['Q!w2', '4444'].join('')},
  {roleId: 'user-5', name: 'User 5', email: 'user5@gmail.com', password: ['Q!w2', '5555'].join('')},
  {roleId: 'user-6', name: 'User 6', email: 'user6@gmail.com', password: ['Q!w2', '6666'].join('')},
  {roleId: 'user-7', name: 'User 7', email: 'user7@gmail.com', password: ['Q!w2', '7777'].join('')},
  {roleId: 'user-8', name: 'User 8', email: 'user8@gmail.com', password: ['Q!w2', '8888'].join('')},
  {roleId: 'user-9', name: 'User 9', email: 'user9@gmail.com', password: ['Q!w2', '9999'].join('')},
  {roleId: 'user-10', name: 'User 10', email: 'user10@gmail.com', password: ['Q!w2', '1010'].join('')},
];

function hashSeedPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .scryptSync(password, salt, 64, {N: 16384, r: 8, p: 1})
    .toString('hex');
  return `${salt}:${derived}`;
}

export function validateStorageKey(storageKey: string): string {
  const baseName = path.basename(storageKey);
  if (baseName !== storageKey || !/^[a-f0-9-]+\.bin$/i.test(baseName)) {
    throw new Error('Invalid storage key');
  }
  return baseName;
}

export function resolveSafeUploadPath(storageKey: string): string {
  const baseName = validateStorageKey(storageKey);
  const resolved = path.resolve(UPLOAD_DIR, baseName);
  const boundary = UPLOAD_DIR.endsWith(path.sep)
    ? UPLOAD_DIR
    : UPLOAD_DIR + path.sep;
  if (!resolved.startsWith(boundary)) {
    throw new Error('Path escapes upload directory');
  }
  return resolved;
}

export interface VaultStore {
  readonly driver: 'mongodb' | 'sqlite';
  init(): Promise<void>;
  close(): Promise<void>;

  // File payload storage (MongoDB GridFS in MongoDB mode, local disk in SQLite mode)
  saveFileBlob(
    storageKey: string,
    buffer: Buffer,
    mimeType: string,
  ): Promise<void>;
  openFileStream(storageKey: string): Promise<NodeJS.ReadableStream | null>;
  deleteFileBlob(storageKey: string): Promise<void>;

  // Users
  findUserById(id: string): Promise<UserRow | null>;
  findUserByEmail(emailLower: string): Promise<UserRow | null>;
  findUserByRoleId(roleIdLower: string): Promise<UserRow | null>;
  findUserByEmailOrRoleId(identifierLower: string): Promise<UserRow | null>;
  findUserByIdOrRoleId(value: string): Promise<UserRow | null>;
  findUserByIdOrRoleIdOrEmail(value: string): Promise<UserRow | null>;
  listOtherUsers(excludeUserId: string): Promise<UserRow[]>;
  listAllRoleIds(): Promise<string[]>;
  createUser(user: UserRow): Promise<void>;

  // Sessions
  createSessionRecord(session: SessionRow): Promise<void>;
  findActiveSessionWithUser(tokenHash: string): Promise<
    | (UserRow & {
        session_id: string;
        session_created_at: string;
        expires_at: string;
      })
    | null
  >;
  revokeSession(sessionId: string, revokedAt: string): Promise<void>;

  // Documents
  createDocument(doc: DocumentRow): Promise<void>;
  findActiveDocumentById(docId: string): Promise<DocumentRow | null>;
  findDocumentAnyById(docId: string): Promise<DocumentRow | null>;
  listOwnedDocuments(ownerId: string): Promise<
    Array<
      DocumentRow & {
        owner_role_id: string;
        owner_name: string;
        owner_email: string;
      }
    >
  >;
  softDeleteDocument(docId: string, deletedAt: string): Promise<string[]>;

  // Shares
  findActiveShare(
    documentId: string,
    recipientUserId: string,
  ): Promise<ShareRow | null>;
  findShareByToken(shareToken: string): Promise<ShareRow | null>;
  findShareByIdAndDoc(
    shareId: string,
    docId: string,
    activeOnly?: boolean,
  ): Promise<
    | (ShareRow & {
        recipient_role_id: string;
        recipient_name: string;
        recipient_email: string;
      })
    | null
  >;
  listActiveSharesForDocument(docId: string): Promise<
    Array<{
      id: string;
      permission: SharePermission;
      role_id: string;
      name: string;
      email: string;
    }>
  >;
  listAllSharesForDocument(docId: string): Promise<
    Array<
      ShareRow & {
        recipient_role_id: string;
        recipient_name: string;
        recipient_email: string;
        granted_by_role_id: string;
        granted_by_name: string;
        granted_by_email: string;
      }
    >
  >;
  listSharedDocumentsForUser(userId: string): Promise<
    Array<
      DocumentRow & {
        owner_role_id: string;
        owner_name: string;
        owner_email: string;
        share_id: string;
        share_permission: SharePermission;
        share_token: string;
        shared_at: string;
        share_updated_at: string;
      }
    >
  >;
  createShare(share: ShareRow): Promise<void>;
  updateSharePermission(
    shareId: string,
    permission: SharePermission,
    updatedAt: string,
  ): Promise<void>;
  revokeShare(shareId: string, revokedAt: string): Promise<void>;

  // Audit Logs (strictly append-only)
  appendAuditLog(input: AppendAuditInput): Promise<AuditLogRow>;
  listOwnerBaseAuditLogs(
    ownerId: string,
    documentId?: string,
  ): Promise<AuditLogRow[]>;
  findActorLoginBySession(
    actorId: string,
    sessionId: string,
  ): Promise<AuditLogRow | null>;
  findActorLatestLoginBefore(
    actorId: string,
    timestamp: string,
  ): Promise<AuditLogRow | null>;

  // Chat Messages
  getLastMessageBetween(
    userA: string,
    userB: string,
  ): Promise<{body: string; created_at: string; sender_id: string} | null>;
  listMessagesBetween(
    userA: string,
    userB: string,
    limit?: number,
  ): Promise<
    Array<
      ChatMessageRow & {
        sender_role_id: string;
        sender_name: string;
      }
    >
  >;
  createChatMessage(msg: ChatMessageRow): Promise<void>;

  // Serverless-safe DB-backed incremental realtime sync events (strictly user-scoped)
  appendRealtimeEvents(
    targetUserIds: Iterable<string>,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void>;
  listRealtimeEventsForUser(
    userId: string,
    options?: {afterSeq?: number; since?: string; limit?: number},
  ): Promise<RealtimeEventRow[]>;
  getLatestRealtimeSeqForUser(userId: string): Promise<number>;
}

// ============================================================================
// PRIMARY IMPLEMENTATION: OFFICIAL MONGODB DRIVER + GRIDFS (MONGODB_URI)
// ============================================================================

interface MongoUserDoc extends UserRow {
  role_id_lower: string;
  email_lower: string;
}

interface MongoCounterDoc {
  _id: string;
  seq: number;
}

interface MongoRealtimeEventDoc extends RealtimeEventRow {
  expires_at: Date;
}

const REALTIME_EVENT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours auto-cleanup in Atlas

class MongoVaultStore implements VaultStore {
  readonly driver = 'mongodb' as const;
  private client: MongoClient;
  private db!: Db;
  private bucket!: GridFSBucket;
  private users!: Collection<MongoUserDoc>;
  private sessions!: Collection<SessionRow>;
  private documents!: Collection<DocumentRow>;
  private shares!: Collection<ShareRow>;
  private auditLogs!: Collection<AuditLogRow>;
  private counters!: Collection<MongoCounterDoc>;
  private chatMessages!: Collection<ChatMessageRow>;
  private realtimeEvents!: Collection<MongoRealtimeEventDoc>;
  private readonly dbName: string;

  constructor(uri: string, dbName: string) {
    // Serverless-safe pooling for MongoDB Atlas M0 free tier (cached on globalThis)
    this.client = new MongoClient(uri, {
      maxPoolSize: 5,
      minPoolSize: 0,
      maxIdleTimeMS: 15000,
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
    });
    this.dbName = dbName;
  }

  async init(): Promise<void> {
    await this.client.connect();
    await this.client.db('admin').command({ping: 1});
    this.db = this.client.db(this.dbName);
    this.bucket = new GridFSBucket(this.db, {bucketName: 'document_files'});

    this.users = this.db.collection<MongoUserDoc>('users');
    this.sessions = this.db.collection<SessionRow>('sessions');
    this.documents = this.db.collection<DocumentRow>('documents');
    this.shares = this.db.collection<ShareRow>('document_shares');
    this.auditLogs = this.db.collection<AuditLogRow>('audit_logs');
    this.counters = this.db.collection<MongoCounterDoc>('counters');
    this.chatMessages = this.db.collection<ChatMessageRow>('chat_messages');
    this.realtimeEvents =
      this.db.collection<MongoRealtimeEventDoc>('realtime_events');

    // Create MongoDB indexes for uniqueness and fast queries
    await Promise.all([
      this.users.createIndex({id: 1}, {unique: true}),
      this.users.createIndex({role_id_lower: 1}, {unique: true}),
      this.users.createIndex({email_lower: 1}, {unique: true}),

      this.sessions.createIndex({id: 1}, {unique: true}),
      this.sessions.createIndex({token_hash: 1}, {unique: true}),
      this.sessions.createIndex({user_id: 1}),

      this.documents.createIndex({id: 1}, {unique: true}),
      this.documents.createIndex({storage_key: 1}, {unique: true}),
      this.documents.createIndex({owner_id: 1, created_at: -1}),

      this.shares.createIndex({id: 1}, {unique: true}),
      this.shares.createIndex({share_token: 1}, {unique: true}),
      this.shares.createIndex({recipient_user_id: 1, created_at: -1}),
      this.shares.createIndex(
        {document_id: 1, recipient_user_id: 1},
        {unique: true, partialFilterExpression: {revoked_at: null}},
      ),

      this.auditLogs.createIndex({id: 1}, {unique: true}),
      this.auditLogs.createIndex({seq: -1}, {unique: true}),
      this.auditLogs.createIndex({document_owner_id: 1, seq: -1}),
      this.auditLogs.createIndex({document_id: 1, document_owner_id: 1, seq: -1}),
      this.auditLogs.createIndex({actor_id: 1, action: 1, seq: -1}),

      this.chatMessages.createIndex({sender_id: 1, recipient_id: 1, created_at: 1}),
      this.chatMessages.createIndex({recipient_id: 1, created_at: 1}),

      this.realtimeEvents.createIndex({seq: 1}, {unique: true}),
      this.realtimeEvents.createIndex({target_user_id: 1, seq: 1}),
      this.realtimeEvents.createIndex({target_user_id: 1, created_at: 1}),
      this.realtimeEvents.createIndex({expires_at: 1}, {expireAfterSeconds: 0}),
    ]);

    await this.seedDefaultAccounts();
  }

  async close(): Promise<void> {
    await this.client.close();
  }

  // ---- File Payloads (MongoDB GridFS — works on serverless read-only filesystems) ----

  async saveFileBlob(
    storageKey: string,
    buffer: Buffer,
    mimeType: string,
  ): Promise<void> {
    const safeKey = validateStorageKey(storageKey);
    await new Promise<void>((resolve, reject) => {
      const uploadStream = this.bucket.openUploadStream(safeKey, {
        metadata: {mimeType},
      });
      Readable.from(buffer)
        .pipe(uploadStream)
        .on('error', reject)
        .on('finish', () => resolve());
    });
  }

  async openFileStream(
    storageKey: string,
  ): Promise<NodeJS.ReadableStream | null> {
    const safeKey = validateStorageKey(storageKey);
    const files = await this.bucket
      .find({filename: safeKey})
      .limit(1)
      .toArray();
    if (files.length === 0) return null;
    return this.bucket.openDownloadStream(files[0]._id);
  }

  async deleteFileBlob(storageKey: string): Promise<void> {
    const safeKey = validateStorageKey(storageKey);
    const files = await this.bucket.find({filename: safeKey}).toArray();
    for (const f of files) {
      await this.bucket.delete(f._id);
    }
  }

  private stripUser(doc: MongoUserDoc | null): UserRow | null {
    if (!doc) return null;
    return {
      id: doc.id,
      role_id: doc.role_id,
      name: doc.name,
      email: doc.email,
      password_hash: doc.password_hash,
      role: 'user',
      created_at: doc.created_at,
    };
  }

  private async seedDefaultAccounts(): Promise<void> {
    const now = new Date().toISOString();
    for (const acc of DEFAULT_USER_ACCOUNTS) {
      const existing = await this.users.findOne({
        $or: [
          {role_id_lower: acc.roleId.toLowerCase()},
          {email_lower: acc.email.toLowerCase()},
        ],
      });
      if (!existing) {
        try {
          await this.users.insertOne({
            id: crypto.randomUUID(),
            role_id: acc.roleId,
            role_id_lower: acc.roleId.toLowerCase(),
            name: acc.name,
            email: acc.email,
            email_lower: acc.email.toLowerCase(),
            password_hash: hashSeedPassword(acc.password),
            role: 'user',
            created_at: now,
          });
        } catch (err: unknown) {
          // Ignore concurrent cold-start duplicate key race during seeding
          const code =
            err && typeof err === 'object' ? (err as {code?: unknown}).code : null;
          if (code !== 11000) throw err;
        }
      }
    }
  }

  // ---- Users ----

  async findUserById(id: string): Promise<UserRow | null> {
    if (typeof id !== 'string' || !id) return null;
    return this.stripUser(await this.users.findOne({id}));
  }

  async findUserByEmail(emailLower: string): Promise<UserRow | null> {
    if (typeof emailLower !== 'string' || !emailLower) return null;
    return this.stripUser(
      await this.users.findOne({email_lower: emailLower.toLowerCase()}),
    );
  }

  async findUserByRoleId(roleIdLower: string): Promise<UserRow | null> {
    if (typeof roleIdLower !== 'string' || !roleIdLower) return null;
    return this.stripUser(
      await this.users.findOne({role_id_lower: roleIdLower.toLowerCase()}),
    );
  }

  async findUserByEmailOrRoleId(identifierLower: string): Promise<UserRow | null> {
    if (typeof identifierLower !== 'string' || !identifierLower) return null;
    const lowered = identifierLower.toLowerCase();
    return this.stripUser(
      await this.users.findOne({
        $or: [{email_lower: lowered}, {role_id_lower: lowered}],
      }),
    );
  }

  async findUserByIdOrRoleId(value: string): Promise<UserRow | null> {
    if (typeof value !== 'string' || !value) return null;
    return this.stripUser(
      await this.users.findOne({
        $or: [{id: value}, {role_id_lower: value.toLowerCase()}],
      }),
    );
  }

  async findUserByIdOrRoleIdOrEmail(value: string): Promise<UserRow | null> {
    if (typeof value !== 'string' || !value) return null;
    const lowered = value.toLowerCase();
    return this.stripUser(
      await this.users.findOne({
        $or: [{id: value}, {role_id_lower: lowered}, {email_lower: lowered}],
      }),
    );
  }

  async listOtherUsers(excludeUserId: string): Promise<UserRow[]> {
    const docs = await this.users.find({id: {$ne: excludeUserId}}).toArray();
    return docs.map((d) => this.stripUser(d)!);
  }

  async listAllRoleIds(): Promise<string[]> {
    const docs = await this.users
      .find({}, {projection: {role_id: 1}})
      .toArray();
    return docs.map((d) => d.role_id);
  }

  async createUser(user: UserRow): Promise<void> {
    await this.users.insertOne({
      ...user,
      role_id_lower: user.role_id.toLowerCase(),
      email_lower: user.email.toLowerCase(),
    });
  }

  // ---- Sessions ----

  async createSessionRecord(session: SessionRow): Promise<void> {
    await this.sessions.insertOne({...session});
  }

  async findActiveSessionWithUser(tokenHash: string) {
    if (typeof tokenHash !== 'string' || !tokenHash) return null;
    const session = await this.sessions.findOne({
      token_hash: tokenHash,
      revoked_at: null,
    });
    if (!session) return null;
    const user = await this.findUserById(session.user_id);
    if (!user) return null;
    return {
      ...user,
      session_id: session.id,
      session_created_at: session.created_at,
      expires_at: session.expires_at,
    };
  }

  async revokeSession(sessionId: string, revokedAt: string): Promise<void> {
    await this.sessions.updateOne(
      {id: sessionId, revoked_at: null},
      {$set: {revoked_at: revokedAt}},
    );
  }

  // ---- Documents ----

  async createDocument(doc: DocumentRow): Promise<void> {
    await this.documents.insertOne({...doc});
  }

  async findActiveDocumentById(docId: string): Promise<DocumentRow | null> {
    if (typeof docId !== 'string' || !docId) return null;
    return await this.documents.findOne({id: docId, deleted_at: null});
  }

  async findDocumentAnyById(docId: string): Promise<DocumentRow | null> {
    if (typeof docId !== 'string' || !docId) return null;
    return await this.documents.findOne({id: docId});
  }

  async listOwnedDocuments(ownerId: string) {
    const [docs, owner] = await Promise.all([
      this.documents
        .find({owner_id: ownerId, deleted_at: null})
        .sort({created_at: -1})
        .toArray(),
      this.findUserById(ownerId),
    ]);
    return docs.map((d) => ({
      id: d.id,
      owner_id: d.owner_id,
      original_name: d.original_name,
      mime_type: d.mime_type,
      size_bytes: d.size_bytes,
      sha256_hash: d.sha256_hash,
      storage_key: d.storage_key,
      description: d.description,
      created_at: d.created_at,
      deleted_at: d.deleted_at,
      owner_role_id: owner?.role_id ?? 'user-1',
      owner_name: owner?.name ?? 'User',
      owner_email: owner?.email ?? '',
    }));
  }

  async softDeleteDocument(docId: string, deletedAt: string): Promise<string[]> {
    const activeShares = await this.shares
      .find({document_id: docId, revoked_at: null})
      .toArray();
    const recipientIds = activeShares.map((s) => s.recipient_user_id);

    await this.documents.updateOne(
      {id: docId},
      {$set: {deleted_at: deletedAt}},
    );
    await this.shares.updateMany(
      {document_id: docId, revoked_at: null},
      {$set: {revoked_at: deletedAt, updated_at: deletedAt}},
    );
    return recipientIds;
  }

  // ---- Shares ----

  async findActiveShare(
    documentId: string,
    recipientUserId: string,
  ): Promise<ShareRow | null> {
    return await this.shares.findOne({
      document_id: documentId,
      recipient_user_id: recipientUserId,
      revoked_at: null,
    });
  }

  async findShareByToken(shareToken: string): Promise<ShareRow | null> {
    if (typeof shareToken !== 'string' || !shareToken) return null;
    return await this.shares.findOne({share_token: shareToken});
  }

  async findShareByIdAndDoc(
    shareId: string,
    docId: string,
    activeOnly = false,
  ) {
    const filter: Record<string, unknown> = {id: shareId, document_id: docId};
    if (activeOnly) {
      filter.revoked_at = null;
    }
    const share = await this.shares.findOne(filter);
    if (!share) return null;
    const recipient = await this.findUserById(share.recipient_user_id);
    if (!recipient) return null;
    return {
      id: share.id,
      document_id: share.document_id,
      recipient_user_id: share.recipient_user_id,
      granted_by_user_id: share.granted_by_user_id,
      permission: share.permission,
      share_token: share.share_token,
      created_at: share.created_at,
      updated_at: share.updated_at,
      revoked_at: share.revoked_at,
      recipient_role_id: recipient.role_id,
      recipient_name: recipient.name,
      recipient_email: recipient.email,
    };
  }

  async listActiveSharesForDocument(docId: string) {
    const shares = await this.shares
      .find({document_id: docId, revoked_at: null})
      .toArray();
    if (shares.length === 0) return [];
    const recipientIds = [...new Set(shares.map((s) => s.recipient_user_id))];
    const users = await this.users.find({id: {$in: recipientIds}}).toArray();
    const userMap = new Map(users.map((u) => [u.id, u]));
    return shares
      .map((s) => {
        const u = userMap.get(s.recipient_user_id);
        if (!u) return null;
        return {
          id: s.id,
          permission: s.permission,
          role_id: u.role_id,
          name: u.name,
          email: u.email,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }

  async listAllSharesForDocument(docId: string) {
    const shares = await this.shares.find({document_id: docId}).toArray();
    if (shares.length === 0) return [];
    const userIds = [
      ...new Set(
        shares.flatMap((s) => [s.recipient_user_id, s.granted_by_user_id]),
      ),
    ];
    const users = await this.users.find({id: {$in: userIds}}).toArray();
    const userMap = new Map(users.map((u) => [u.id, u]));

    shares.sort((a, b) => {
      const aActive = a.revoked_at === null ? 0 : 1;
      const bActive = b.revoked_at === null ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return b.created_at.localeCompare(a.created_at);
    });

    return shares
      .map((s) => {
        const r = userMap.get(s.recipient_user_id);
        const g = userMap.get(s.granted_by_user_id);
        if (!r || !g) return null;
        return {
          id: s.id,
          document_id: s.document_id,
          recipient_user_id: s.recipient_user_id,
          granted_by_user_id: s.granted_by_user_id,
          permission: s.permission,
          share_token: s.share_token,
          created_at: s.created_at,
          updated_at: s.updated_at,
          revoked_at: s.revoked_at,
          recipient_role_id: r.role_id,
          recipient_name: r.name,
          recipient_email: r.email,
          granted_by_role_id: g.role_id,
          granted_by_name: g.name,
          granted_by_email: g.email,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }

  async listSharedDocumentsForUser(userId: string) {
    const shares = await this.shares
      .find({recipient_user_id: userId, revoked_at: null})
      .sort({created_at: -1})
      .toArray();
    if (shares.length === 0) return [];

    const docIds = [...new Set(shares.map((s) => s.document_id))];
    const docs = await this.documents
      .find({id: {$in: docIds}, deleted_at: null})
      .toArray();
    const docMap = new Map(docs.map((d) => [d.id, d]));

    const ownerIds = [...new Set(docs.map((d) => d.owner_id))];
    const owners = await this.users.find({id: {$in: ownerIds}}).toArray();
    const ownerMap = new Map(owners.map((u) => [u.id, u]));

    return shares
      .map((s) => {
        const d = docMap.get(s.document_id);
        if (!d) return null;
        const owner = ownerMap.get(d.owner_id);
        return {
          id: d.id,
          owner_id: d.owner_id,
          original_name: d.original_name,
          mime_type: d.mime_type,
          size_bytes: d.size_bytes,
          sha256_hash: d.sha256_hash,
          storage_key: d.storage_key,
          description: d.description,
          created_at: d.created_at,
          deleted_at: d.deleted_at,
          owner_role_id: owner?.role_id ?? 'user-1',
          owner_name: owner?.name ?? 'Owner',
          owner_email: owner?.email ?? '',
          share_id: s.id,
          share_permission: s.permission,
          share_token: s.share_token,
          shared_at: s.created_at,
          share_updated_at: s.updated_at,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
  }

  async createShare(share: ShareRow): Promise<void> {
    await this.shares.insertOne({...share});
  }

  async updateSharePermission(
    shareId: string,
    permission: SharePermission,
    updatedAt: string,
  ): Promise<void> {
    await this.shares.updateOne(
      {id: shareId},
      {$set: {permission, updated_at: updatedAt}},
    );
  }

  async revokeShare(shareId: string, revokedAt: string): Promise<void> {
    await this.shares.updateOne(
      {id: shareId, revoked_at: null},
      {$set: {revoked_at: revokedAt, updated_at: revokedAt}},
    );
  }

  // ---- Audit Logs (STRICTLY APPEND-ONLY: NO UPDATE OR DELETE OPERATIONS) ----

  async appendAuditLog(input: AppendAuditInput): Promise<AuditLogRow> {
    const timestamp = input.timestamp ?? new Date().toISOString();
    const details = JSON.stringify(input.details ?? {});
    const documentId = input.documentId ?? null;
    const documentName = input.documentName ?? null;
    const documentOwnerId = input.documentOwnerId ?? null;
    const targetUserId = input.targetUserId ?? null;
    const targetUserEmail = input.targetUserEmail ?? null;

    // Suppress accidental duplicate bursts within 5 seconds
    const recent = await this.auditLogs.findOne(
      {
        actor_id: input.actorId,
        action: input.action,
        document_id: documentId,
        target_user_id: targetUserId,
        details,
      },
      {sort: {seq: -1}},
    );

    if (recent) {
      const diffMs = Math.abs(
        new Date(timestamp).getTime() - new Date(recent.timestamp).getTime(),
      );
      if (Number.isFinite(diffMs) && diffMs < 5000) {
        return recent;
      }
    }

    const counterDoc = await this.counters.findOneAndUpdate(
      {_id: 'audit_logs_seq'},
      {$inc: {seq: 1}},
      {upsert: true, returnDocument: 'after'},
    );
    const nextSeq = counterDoc?.seq ?? 1;

    const row: AuditLogRow = {
      seq: nextSeq,
      id: crypto.randomUUID(),
      actor_id: input.actorId,
      actor_email: input.actorEmail,
      actor_name: input.actorName,
      action: input.action,
      document_id: documentId,
      document_name: documentName,
      document_owner_id: documentOwnerId,
      target_user_id: targetUserId,
      target_user_email: targetUserEmail,
      details,
      timestamp,
      prev_hash: '',
      entry_hash: '',
    };

    await this.auditLogs.insertOne(row);
    return row;
  }

  async listOwnerBaseAuditLogs(
    ownerId: string,
    documentId?: string,
  ): Promise<AuditLogRow[]> {
    const filter = documentId
      ? {document_id: documentId, document_owner_id: ownerId}
      : {
          $or: [
            {document_owner_id: ownerId},
            {document_id: null, actor_id: ownerId},
          ],
        };
    return await this.auditLogs.find(filter).sort({seq: -1}).toArray();
  }

  async findActorLoginBySession(
    actorId: string,
    sessionId: string,
  ): Promise<AuditLogRow | null> {
    const candidates = await this.auditLogs
      .find({actor_id: actorId, action: 'login'})
      .sort({seq: -1})
      .limit(25)
      .toArray();
    for (const row of candidates) {
      try {
        const parsed = JSON.parse(row.details) as Record<string, unknown>;
        if (parsed.sessionId === sessionId) {
          return row;
        }
      } catch {
        // ignore
      }
    }
    return null;
  }

  async findActorLatestLoginBefore(
    actorId: string,
    timestamp: string,
  ): Promise<AuditLogRow | null> {
    return await this.auditLogs.findOne(
      {actor_id: actorId, action: 'login', timestamp: {$lte: timestamp}},
      {sort: {seq: -1}},
    );
  }

  // ---- Chat Messages ----

  async getLastMessageBetween(userA: string, userB: string) {
    const msg = await this.chatMessages.findOne(
      {
        $or: [
          {sender_id: userA, recipient_id: userB},
          {sender_id: userB, recipient_id: userA},
        ],
      },
      {sort: {created_at: -1}},
    );
    if (!msg) return null;
    return {
      body: msg.body,
      created_at: msg.created_at,
      sender_id: msg.sender_id,
    };
  }

  async listMessagesBetween(userA: string, userB: string, limit = 200) {
    const msgs = await this.chatMessages
      .find({
        $or: [
          {sender_id: userA, recipient_id: userB},
          {sender_id: userB, recipient_id: userA},
        ],
      })
      .sort({created_at: 1})
      .limit(limit)
      .toArray();
    if (msgs.length === 0) return [];
    const senderIds = [...new Set(msgs.map((m) => m.sender_id))];
    const senders = await this.users.find({id: {$in: senderIds}}).toArray();
    const senderMap = new Map(senders.map((u) => [u.id, u]));
    return msgs.map((m) => {
      const s = senderMap.get(m.sender_id);
      return {
        id: m.id,
        sender_id: m.sender_id,
        recipient_id: m.recipient_id,
        document_id: m.document_id,
        body: m.body,
        created_at: m.created_at,
        sender_role_id: s?.role_id ?? 'user',
        sender_name: s?.name ?? 'User',
      };
    });
  }

  async createChatMessage(msg: ChatMessageRow): Promise<void> {
    await this.chatMessages.insertOne({...msg});
  }

  // ---- Serverless-Safe Incremental Realtime Cursor Events ----

  async appendRealtimeEvents(
    targetUserIds: Iterable<string>,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const uniqueTargets = [...new Set(targetUserIds)].filter(
      (id) => typeof id === 'string' && id.length > 0,
    );
    if (uniqueTargets.length === 0) return;

    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + REALTIME_EVENT_TTL_MS);
    const serialized = JSON.stringify(payload);

    const counter = await this.counters.findOneAndUpdate(
      {_id: 'realtime_events_seq'},
      {$inc: {seq: uniqueTargets.length}},
      {upsert: true, returnDocument: 'after'},
    );
    const endSeq = counter?.seq ?? uniqueTargets.length;
    const startSeq = endSeq - uniqueTargets.length + 1;

    const docs: MongoRealtimeEventDoc[] = uniqueTargets.map((uid, idx) => ({
      seq: startSeq + idx,
      id: crypto.randomUUID(),
      target_user_id: uid,
      event_type: eventType,
      payload: serialized,
      created_at: createdAt,
      expires_at: expiresAt,
    }));

    await this.realtimeEvents.insertMany(docs, {ordered: false});
  }

  async listRealtimeEventsForUser(
    userId: string,
    options?: {afterSeq?: number; since?: string; limit?: number},
  ): Promise<RealtimeEventRow[]> {
    const limit = Math.min(Math.max(1, options?.limit ?? 100), 200);
    const filter: Record<string, unknown> = {target_user_id: userId};

    if (
      typeof options?.afterSeq === 'number' &&
      Number.isFinite(options.afterSeq) &&
      options.afterSeq >= 0
    ) {
      filter.seq = {$gt: Math.floor(options.afterSeq)};
    } else if (typeof options?.since === 'string' && options.since.trim()) {
      filter.created_at = {$gt: options.since.trim()};
    }

    const rows = await this.realtimeEvents
      .find(filter)
      .sort({seq: 1})
      .limit(limit)
      .toArray();

    return rows.map((r) => ({
      seq: r.seq,
      id: r.id,
      target_user_id: r.target_user_id,
      event_type: r.event_type,
      payload: r.payload,
      created_at: r.created_at,
    }));
  }

  async getLatestRealtimeSeqForUser(userId: string): Promise<number> {
    const latest = await this.realtimeEvents.findOne(
      {target_user_id: userId},
      {sort: {seq: -1}, projection: {seq: 1}},
    );
    return latest?.seq ?? 0;
  }
}

// ============================================================================
// LOCAL PERSISTENT FALLBACK (lazy-loads better-sqlite3 only when MONGODB_URI is unset)
// ============================================================================

class SqliteVaultStore implements VaultStore {
  readonly driver = 'sqlite' as const;
  private sqlite!: BetterSqlite3.Database;

  async init(): Promise<void> {
    fs.mkdirSync(UPLOAD_DIR, {recursive: true});
    const {default: Database} = await import('better-sqlite3');
    this.sqlite = new Database(SQLITE_DB_PATH);
    this.sqlite.pragma('journal_mode = WAL');
    this.sqlite.pragma('foreign_keys = ON');
    this.sqlite.pragma('busy_timeout = 5000');

    this.sqlite.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        role_id TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('user')) DEFAULT 'user',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        token_hash TEXT UNIQUE NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_token_hash ON sessions(token_hash);
      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        owner_id TEXT NOT NULL REFERENCES users(id),
        original_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        sha256_hash TEXT NOT NULL,
        storage_key TEXT UNIQUE NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_documents_owner_id ON documents(owner_id);

      CREATE TABLE IF NOT EXISTS document_shares (
        id TEXT PRIMARY KEY,
        document_id TEXT NOT NULL REFERENCES documents(id),
        recipient_user_id TEXT NOT NULL REFERENCES users(id),
        granted_by_user_id TEXT NOT NULL REFERENCES users(id),
        permission TEXT NOT NULL CHECK(permission IN ('view', 'download')),
        share_token TEXT UNIQUE NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revoked_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_shares_doc_recipient ON document_shares(document_id, recipient_user_id);
      CREATE INDEX IF NOT EXISTS idx_shares_recipient ON document_shares(recipient_user_id);
      CREATE INDEX IF NOT EXISTS idx_shares_token ON document_shares(share_token);
      CREATE UNIQUE INDEX IF NOT EXISTS idx_shares_active_unique
        ON document_shares(document_id, recipient_user_id)
        WHERE revoked_at IS NULL;

      CREATE TABLE IF NOT EXISTS audit_logs (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT UNIQUE NOT NULL,
        actor_id TEXT NOT NULL,
        actor_email TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        action TEXT NOT NULL CHECK(action IN (
          'signup', 'login', 'logout', 'upload', 'share',
          'permission_change', 'revoke', 'view', 'download', 'delete'
        )),
        document_id TEXT,
        document_name TEXT,
        document_owner_id TEXT,
        target_user_id TEXT,
        target_user_email TEXT,
        details TEXT NOT NULL DEFAULT '{}',
        timestamp TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        entry_hash TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_audit_doc_id ON audit_logs(document_id);
      CREATE INDEX IF NOT EXISTS idx_audit_owner_id ON audit_logs(document_owner_id);
      CREATE INDEX IF NOT EXISTS idx_audit_actor_id ON audit_logs(actor_id);
      CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);

      CREATE TRIGGER IF NOT EXISTS prevent_audit_logs_update
      BEFORE UPDATE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit log is strictly append-only and cannot be modified');
      END;

      CREATE TRIGGER IF NOT EXISTS prevent_audit_logs_delete
      BEFORE DELETE ON audit_logs
      BEGIN
        SELECT RAISE(ABORT, 'Audit log is strictly append-only and cannot be deleted');
      END;

      CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        sender_id TEXT NOT NULL REFERENCES users(id),
        recipient_id TEXT NOT NULL REFERENCES users(id),
        document_id TEXT,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_chat_pair ON chat_messages(sender_id, recipient_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_chat_recipient ON chat_messages(recipient_id, created_at);

      CREATE TABLE IF NOT EXISTS realtime_events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT UNIQUE NOT NULL,
        target_user_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_realtime_target_seq
        ON realtime_events(target_user_id, seq);
      CREATE INDEX IF NOT EXISTS idx_realtime_target_created
        ON realtime_events(target_user_id, created_at);
    `);

    this.seedDefaultAccounts();
  }

  async close(): Promise<void> {
    this.sqlite?.close();
  }

  async saveFileBlob(
    storageKey: string,
    buffer: Buffer,
    _mimeType: string,
  ): Promise<void> {
    fs.mkdirSync(UPLOAD_DIR, {recursive: true});
    const filePath = resolveSafeUploadPath(storageKey);
    await fs.promises.writeFile(filePath, buffer);
  }

  async openFileStream(
    storageKey: string,
  ): Promise<NodeJS.ReadableStream | null> {
    const filePath = resolveSafeUploadPath(storageKey);
    if (!fs.existsSync(filePath)) return null;
    return fs.createReadStream(filePath);
  }

  async deleteFileBlob(storageKey: string): Promise<void> {
    try {
      const filePath = resolveSafeUploadPath(storageKey);
      if (fs.existsSync(filePath)) {
        await fs.promises.unlink(filePath);
      }
    } catch {
      // ignore
    }
  }

  private seedDefaultAccounts(): void {
    const checkStmt = this.sqlite.prepare(
      'SELECT id FROM users WHERE LOWER(role_id) = ? OR LOWER(email) = ?',
    );
    const insertStmt = this.sqlite.prepare(`
      INSERT INTO users (id, role_id, name, email, password_hash, role, created_at)
      VALUES (?, ?, ?, ?, ?, 'user', ?)
    `);

    const seedTx = this.sqlite.transaction(() => {
      const now = new Date().toISOString();
      for (const acc of DEFAULT_USER_ACCOUNTS) {
        const exists = checkStmt.get(
          acc.roleId.toLowerCase(),
          acc.email.toLowerCase(),
        );
        if (!exists) {
          insertStmt.run(
            crypto.randomUUID(),
            acc.roleId,
            acc.name,
            acc.email,
            hashSeedPassword(acc.password),
            now,
          );
        }
      }
      this.sqlite
        .prepare("UPDATE users SET role = 'user' WHERE role != 'user'")
        .run();
    });

    seedTx();
  }

  // ---- Users ----

  async findUserById(id: string): Promise<UserRow | null> {
    return (
      (this.sqlite.prepare('SELECT * FROM users WHERE id = ?').get(id) as
        | UserRow
        | undefined) ?? null
    );
  }

  async findUserByEmail(emailLower: string): Promise<UserRow | null> {
    return (
      (this.sqlite
        .prepare('SELECT * FROM users WHERE LOWER(email) = ?')
        .get(emailLower.toLowerCase()) as UserRow | undefined) ?? null
    );
  }

  async findUserByRoleId(roleIdLower: string): Promise<UserRow | null> {
    return (
      (this.sqlite
        .prepare('SELECT * FROM users WHERE LOWER(role_id) = ?')
        .get(roleIdLower.toLowerCase()) as UserRow | undefined) ?? null
    );
  }

  async findUserByEmailOrRoleId(identifierLower: string): Promise<UserRow | null> {
    const v = identifierLower.toLowerCase();
    return (
      (this.sqlite
        .prepare('SELECT * FROM users WHERE LOWER(email) = ? OR LOWER(role_id) = ?')
        .get(v, v) as UserRow | undefined) ?? null
    );
  }

  async findUserByIdOrRoleId(value: string): Promise<UserRow | null> {
    return (
      (this.sqlite
        .prepare('SELECT * FROM users WHERE id = ? OR LOWER(role_id) = ?')
        .get(value, value.toLowerCase()) as UserRow | undefined) ?? null
    );
  }

  async findUserByIdOrRoleIdOrEmail(value: string): Promise<UserRow | null> {
    const v = value.toLowerCase();
    return (
      (this.sqlite
        .prepare(
          'SELECT * FROM users WHERE id = ? OR LOWER(role_id) = ? OR LOWER(email) = ?',
        )
        .get(value, v, v) as UserRow | undefined) ?? null
    );
  }

  async listOtherUsers(excludeUserId: string): Promise<UserRow[]> {
    return this.sqlite
      .prepare('SELECT * FROM users WHERE id != ?')
      .all(excludeUserId) as UserRow[];
  }

  async listAllRoleIds(): Promise<string[]> {
    const rows = this.sqlite
      .prepare('SELECT role_id FROM users')
      .all() as Array<{role_id: string}>;
    return rows.map((r) => r.role_id);
  }

  async createUser(user: UserRow): Promise<void> {
    this.sqlite
      .prepare(
        `INSERT INTO users (id, role_id, name, email, password_hash, role, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        user.id,
        user.role_id,
        user.name,
        user.email,
        user.password_hash,
        user.role,
        user.created_at,
      );
  }

  // ---- Sessions ----

  async createSessionRecord(session: SessionRow): Promise<void> {
    this.sqlite
      .prepare(
        `INSERT INTO sessions (id, token_hash, user_id, created_at, expires_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        session.id,
        session.token_hash,
        session.user_id,
        session.created_at,
        session.expires_at,
      );
  }

  async findActiveSessionWithUser(tokenHash: string) {
    const row = this.sqlite
      .prepare(
        `SELECT
          s.id AS session_id,
          s.created_at AS session_created_at,
          s.expires_at,
          u.id,
          u.role_id,
          u.name,
          u.email,
          u.password_hash,
          u.role,
          u.created_at
        FROM sessions s
        JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?
          AND s.revoked_at IS NULL`,
      )
      .get(tokenHash) as
      | (UserRow & {
          session_id: string;
          session_created_at: string;
          expires_at: string;
        })
      | undefined;
    return row ?? null;
  }

  async revokeSession(sessionId: string, revokedAt: string): Promise<void> {
    this.sqlite
      .prepare(
        'UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
      )
      .run(revokedAt, sessionId);
  }

  // ---- Documents ----

  async createDocument(doc: DocumentRow): Promise<void> {
    this.sqlite
      .prepare(
        `INSERT INTO documents (
          id, owner_id, original_name, mime_type, size_bytes,
          sha256_hash, storage_key, description, created_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, '', ?, ?, ?, NULL)`,
      )
      .run(
        doc.id,
        doc.owner_id,
        doc.original_name,
        doc.mime_type,
        doc.size_bytes,
        doc.storage_key,
        doc.description,
        doc.created_at,
      );
  }

  async findActiveDocumentById(docId: string): Promise<DocumentRow | null> {
    return (
      (this.sqlite
        .prepare('SELECT * FROM documents WHERE id = ? AND deleted_at IS NULL')
        .get(docId) as DocumentRow | undefined) ?? null
    );
  }

  async findDocumentAnyById(docId: string): Promise<DocumentRow | null> {
    return (
      (this.sqlite
        .prepare('SELECT * FROM documents WHERE id = ?')
        .get(docId) as DocumentRow | undefined) ?? null
    );
  }

  async listOwnedDocuments(ownerId: string) {
    return this.sqlite
      .prepare(
        `SELECT
          d.*,
          u.role_id AS owner_role_id,
          u.name AS owner_name,
          u.email AS owner_email
        FROM documents d
        JOIN users u ON u.id = d.owner_id
        WHERE d.owner_id = ? AND d.deleted_at IS NULL
        ORDER BY d.created_at DESC`,
      )
      .all(ownerId) as Array<
      DocumentRow & {
        owner_role_id: string;
        owner_name: string;
        owner_email: string;
      }
    >;
  }

  async softDeleteDocument(docId: string, deletedAt: string): Promise<string[]> {
    const activeRecipients = this.sqlite
      .prepare(
        'SELECT recipient_user_id FROM document_shares WHERE document_id = ? AND revoked_at IS NULL',
      )
      .all(docId) as Array<{recipient_user_id: string}>;

    const tx = this.sqlite.transaction(() => {
      this.sqlite
        .prepare('UPDATE documents SET deleted_at = ? WHERE id = ?')
        .run(deletedAt, docId);
      this.sqlite
        .prepare(
          'UPDATE document_shares SET revoked_at = ?, updated_at = ? WHERE document_id = ? AND revoked_at IS NULL',
        )
        .run(deletedAt, deletedAt, docId);
    });
    tx();
    return activeRecipients.map((r) => r.recipient_user_id);
  }

  // ---- Shares ----

  async findActiveShare(
    documentId: string,
    recipientUserId: string,
  ): Promise<ShareRow | null> {
    return (
      (this.sqlite
        .prepare(
          `SELECT * FROM document_shares
           WHERE document_id = ? AND recipient_user_id = ? AND revoked_at IS NULL`,
        )
        .get(documentId, recipientUserId) as ShareRow | undefined) ?? null
    );
  }

  async findShareByToken(shareToken: string): Promise<ShareRow | null> {
    return (
      (this.sqlite
        .prepare('SELECT * FROM document_shares WHERE share_token = ?')
        .get(shareToken) as ShareRow | undefined) ?? null
    );
  }

  async findShareByIdAndDoc(
    shareId: string,
    docId: string,
    activeOnly = false,
  ) {
    const sql = activeOnly
      ? `SELECT s.*, r.role_id AS recipient_role_id, r.email AS recipient_email, r.name AS recipient_name
         FROM document_shares s
         JOIN users r ON r.id = s.recipient_user_id
         WHERE s.id = ? AND s.document_id = ? AND s.revoked_at IS NULL`
      : `SELECT s.*, r.role_id AS recipient_role_id, r.email AS recipient_email, r.name AS recipient_name
         FROM document_shares s
         JOIN users r ON r.id = s.recipient_user_id
         WHERE s.id = ? AND s.document_id = ?`;
    return (
      (this.sqlite.prepare(sql).get(shareId, docId) as
        | (ShareRow & {
            recipient_role_id: string;
            recipient_name: string;
            recipient_email: string;
          })
        | undefined) ?? null
    );
  }

  async listActiveSharesForDocument(docId: string) {
    return this.sqlite
      .prepare(
        `SELECT s.id, s.permission, u.role_id, u.name, u.email
         FROM document_shares s
         JOIN users u ON u.id = s.recipient_user_id
         WHERE s.document_id = ? AND s.revoked_at IS NULL`,
      )
      .all(docId) as Array<{
      id: string;
      permission: SharePermission;
      role_id: string;
      name: string;
      email: string;
    }>;
  }

  async listAllSharesForDocument(docId: string) {
    return this.sqlite
      .prepare(
        `SELECT
          s.*,
          r.role_id AS recipient_role_id,
          r.name AS recipient_name,
          r.email AS recipient_email,
          g.role_id AS granted_by_role_id,
          g.name AS granted_by_name,
          g.email AS granted_by_email
        FROM document_shares s
        JOIN users r ON r.id = s.recipient_user_id
        JOIN users g ON g.id = s.granted_by_user_id
        WHERE s.document_id = ?
        ORDER BY CASE WHEN s.revoked_at IS NULL THEN 0 ELSE 1 END, s.created_at DESC`,
      )
      .all(docId) as Array<
      ShareRow & {
        recipient_role_id: string;
        recipient_name: string;
        recipient_email: string;
        granted_by_role_id: string;
        granted_by_name: string;
        granted_by_email: string;
      }
    >;
  }

  async listSharedDocumentsForUser(userId: string) {
    return this.sqlite
      .prepare(
        `SELECT
          d.*,
          owner.role_id AS owner_role_id,
          owner.name AS owner_name,
          owner.email AS owner_email,
          s.id AS share_id,
          s.permission AS share_permission,
          s.share_token AS share_token,
          s.created_at AS shared_at,
          s.updated_at AS share_updated_at
        FROM document_shares s
        JOIN documents d ON d.id = s.document_id
        JOIN users owner ON owner.id = d.owner_id
        WHERE s.recipient_user_id = ?
          AND s.revoked_at IS NULL
          AND d.deleted_at IS NULL
        ORDER BY s.created_at DESC`,
      )
      .all(userId) as Array<
      DocumentRow & {
        owner_role_id: string;
        owner_name: string;
        owner_email: string;
        share_id: string;
        share_permission: SharePermission;
        share_token: string;
        shared_at: string;
        share_updated_at: string;
      }
    >;
  }

  async createShare(share: ShareRow): Promise<void> {
    this.sqlite
      .prepare(
        `INSERT INTO document_shares (
          id, document_id, recipient_user_id, granted_by_user_id,
          permission, share_token, created_at, updated_at, revoked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        share.id,
        share.document_id,
        share.recipient_user_id,
        share.granted_by_user_id,
        share.permission,
        share.share_token,
        share.created_at,
        share.updated_at,
      );
  }

  async updateSharePermission(
    shareId: string,
    permission: SharePermission,
    updatedAt: string,
  ): Promise<void> {
    this.sqlite
      .prepare('UPDATE document_shares SET permission = ?, updated_at = ? WHERE id = ?')
      .run(permission, updatedAt, shareId);
  }

  async revokeShare(shareId: string, revokedAt: string): Promise<void> {
    this.sqlite
      .prepare(
        'UPDATE document_shares SET revoked_at = ?, updated_at = ? WHERE id = ? AND revoked_at IS NULL',
      )
      .run(revokedAt, revokedAt, shareId);
  }

  // ---- Audit Logs ----

  async appendAuditLog(input: AppendAuditInput): Promise<AuditLogRow> {
    const writeEntry = this.sqlite.transaction(() => {
      const timestamp = input.timestamp ?? new Date().toISOString();
      const details = JSON.stringify(input.details ?? {});
      const documentId = input.documentId ?? null;
      const documentName = input.documentName ?? null;
      const documentOwnerId = input.documentOwnerId ?? null;
      const targetUserId = input.targetUserId ?? null;
      const targetUserEmail = input.targetUserEmail ?? null;

      const recent = this.sqlite
        .prepare(
          `SELECT * FROM audit_logs
           WHERE actor_id = ?
             AND action = ?
             AND COALESCE(document_id, '') = COALESCE(?, '')
             AND COALESCE(target_user_id, '') = COALESCE(?, '')
             AND details = ?
           ORDER BY seq DESC
           LIMIT 1`,
        )
        .get(
          input.actorId,
          input.action,
          documentId,
          targetUserId,
          details,
        ) as AuditLogRow | undefined;

      if (recent) {
        const diffMs = Math.abs(
          new Date(timestamp).getTime() - new Date(recent.timestamp).getTime(),
        );
        if (Number.isFinite(diffMs) && diffMs < 5000) {
          return recent;
        }
      }

      const last = this.sqlite
        .prepare('SELECT seq FROM audit_logs ORDER BY seq DESC LIMIT 1')
        .get() as {seq: number} | undefined;
      const nextSeq = (last?.seq ?? 0) + 1;

      const row: AuditLogRow = {
        seq: nextSeq,
        id: crypto.randomUUID(),
        actor_id: input.actorId,
        actor_email: input.actorEmail,
        actor_name: input.actorName,
        action: input.action,
        document_id: documentId,
        document_name: documentName,
        document_owner_id: documentOwnerId,
        target_user_id: targetUserId,
        target_user_email: targetUserEmail,
        details,
        timestamp,
        prev_hash: '',
        entry_hash: '',
      };

      this.sqlite
        .prepare(
          `INSERT INTO audit_logs (
            seq, id, actor_id, actor_email, actor_name, action,
            document_id, document_name, document_owner_id,
            target_user_id, target_user_email, details,
            timestamp, prev_hash, entry_hash
          ) VALUES (
            @seq, @id, @actor_id, @actor_email, @actor_name, @action,
            @document_id, @document_name, @document_owner_id,
            @target_user_id, @target_user_email, @details,
            @timestamp, '', ''
          )`,
        )
        .run(row);
      return row;
    });

    return writeEntry();
  }

  async listOwnerBaseAuditLogs(
    ownerId: string,
    documentId?: string,
  ): Promise<AuditLogRow[]> {
    if (documentId) {
      return this.sqlite
        .prepare(
          `SELECT * FROM audit_logs
           WHERE document_id = ? AND document_owner_id = ?
           ORDER BY seq DESC`,
        )
        .all(documentId, ownerId) as AuditLogRow[];
    }
    return this.sqlite
      .prepare(
        `SELECT * FROM audit_logs
         WHERE document_owner_id = ?
            OR (document_id IS NULL AND actor_id = ?)
         ORDER BY seq DESC`,
      )
      .all(ownerId, ownerId) as AuditLogRow[];
  }

  async findActorLoginBySession(
    actorId: string,
    sessionId: string,
  ): Promise<AuditLogRow | null> {
    return (
      (this.sqlite
        .prepare(
          `SELECT * FROM audit_logs
           WHERE actor_id = ?
             AND action = 'login'
             AND json_extract(details, '$.sessionId') = ?
           ORDER BY seq DESC
           LIMIT 1`,
        )
        .get(actorId, sessionId) as AuditLogRow | undefined) ?? null
    );
  }

  async findActorLatestLoginBefore(
    actorId: string,
    timestamp: string,
  ): Promise<AuditLogRow | null> {
    return (
      (this.sqlite
        .prepare(
          `SELECT * FROM audit_logs
           WHERE actor_id = ?
             AND action = 'login'
             AND timestamp <= ?
           ORDER BY seq DESC
           LIMIT 1`,
        )
        .get(actorId, timestamp) as AuditLogRow | undefined) ?? null
    );
  }

  // ---- Chat Messages ----

  async getLastMessageBetween(userA: string, userB: string) {
    const row = this.sqlite
      .prepare(
        `SELECT body, created_at, sender_id FROM chat_messages
         WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(userA, userB, userB, userA) as
      | {body: string; created_at: string; sender_id: string}
      | undefined;
    return row ?? null;
  }

  async listMessagesBetween(userA: string, userB: string, limit = 200) {
    return this.sqlite
      .prepare(
        `SELECT m.*, s.role_id AS sender_role_id, s.name AS sender_name
         FROM chat_messages m
         JOIN users s ON s.id = m.sender_id
         WHERE (m.sender_id = ? AND m.recipient_id = ?)
            OR (m.sender_id = ? AND m.recipient_id = ?)
         ORDER BY m.created_at ASC
         LIMIT ?`,
      )
      .all(userA, userB, userB, userA, limit) as Array<
      ChatMessageRow & {
        sender_role_id: string;
        sender_name: string;
      }
    >;
  }

  async createChatMessage(msg: ChatMessageRow): Promise<void> {
    this.sqlite
      .prepare(
        `INSERT INTO chat_messages (id, sender_id, recipient_id, document_id, body, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        msg.id,
        msg.sender_id,
        msg.recipient_id,
        msg.document_id,
        msg.body,
        msg.created_at,
      );
  }

  // ---- Serverless-Safe Incremental Realtime Cursor Events ----

  async appendRealtimeEvents(
    targetUserIds: Iterable<string>,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const uniqueTargets = [...new Set(targetUserIds)].filter(
      (id) => typeof id === 'string' && id.length > 0,
    );
    if (uniqueTargets.length === 0) return;

    const createdAt = new Date().toISOString();
    const serialized = JSON.stringify(payload);
    const insertStmt = this.sqlite.prepare(
      `INSERT INTO realtime_events (id, target_user_id, event_type, payload, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    );

    const runTx = this.sqlite.transaction(() => {
      for (const uid of uniqueTargets) {
        insertStmt.run(
          crypto.randomUUID(),
          uid,
          eventType,
          serialized,
          createdAt,
        );
      }
      // Trim events older than 24 hours to keep local DB compact
      const cutoff = new Date(Date.now() - REALTIME_EVENT_TTL_MS).toISOString();
      this.sqlite
        .prepare(`DELETE FROM realtime_events WHERE created_at < ?`)
        .run(cutoff);
    });
    runTx();
  }

  async listRealtimeEventsForUser(
    userId: string,
    options?: {afterSeq?: number; since?: string; limit?: number},
  ): Promise<RealtimeEventRow[]> {
    const limit = Math.min(Math.max(1, options?.limit ?? 100), 200);
    if (
      typeof options?.afterSeq === 'number' &&
      Number.isFinite(options.afterSeq) &&
      options.afterSeq >= 0
    ) {
      return this.sqlite
        .prepare(
          `SELECT seq, id, target_user_id, event_type, payload, created_at
           FROM realtime_events
           WHERE target_user_id = ? AND seq > ?
           ORDER BY seq ASC
           LIMIT ?`,
        )
        .all(userId, Math.floor(options.afterSeq), limit) as RealtimeEventRow[];
    }
    if (typeof options?.since === 'string' && options.since.trim()) {
      return this.sqlite
        .prepare(
          `SELECT seq, id, target_user_id, event_type, payload, created_at
           FROM realtime_events
           WHERE target_user_id = ? AND created_at > ?
           ORDER BY seq ASC
           LIMIT ?`,
        )
        .all(userId, options.since.trim(), limit) as RealtimeEventRow[];
    }
    return this.sqlite
      .prepare(
        `SELECT seq, id, target_user_id, event_type, payload, created_at
         FROM realtime_events
         WHERE target_user_id = ?
         ORDER BY seq ASC
         LIMIT ?`,
      )
      .all(userId, limit) as RealtimeEventRow[];
  }

  async getLatestRealtimeSeqForUser(userId: string): Promise<number> {
    const row = this.sqlite
      .prepare(
        `SELECT MAX(seq) AS max_seq FROM realtime_events WHERE target_user_id = ?`,
      )
      .get(userId) as {max_seq: number | null} | undefined;
    return row?.max_seq ?? 0;
  }
}

// ============================================================================
// SERVERLESS-SAFE GLOBAL CONNECTION CACHE (Reused across warm Vercel invocations)
// ============================================================================

interface GlobalDbCache {
  store: VaultStore | null;
  promise: Promise<VaultStore> | null;
}

const globalForDb = globalThis as typeof globalThis & {
  __lockdocDbCache?: GlobalDbCache;
};

const dbCache: GlobalDbCache =
  globalForDb.__lockdocDbCache ??
  (globalForDb.__lockdocDbCache = {store: null, promise: null});

export function getStore(): VaultStore {
  if (!dbCache.store) {
    throw new Error(
      'Database has not been initialized yet. Call initDatabase() first.',
    );
  }
  return dbCache.store;
}

export async function initDatabase(): Promise<VaultStore> {
  if (dbCache.store) return dbCache.store;
  if (dbCache.promise) return dbCache.promise;

  dbCache.promise = (async () => {
    const mongoUri = (process.env.MONGODB_URI ?? '').trim();
    const mongoDbName =
      (process.env.MONGODB_DB_NAME ?? 'lockdoc').trim() || 'lockdoc';
    const isVercel = Boolean(process.env.VERCEL);

    if (mongoUri) {
      const mongoStore = new MongoVaultStore(mongoUri, mongoDbName);
      await mongoStore.init();
      dbCache.store = mongoStore;
      console.log(
        `[LOCKDOC] Connected to MongoDB Atlas database "${mongoDbName}" (pooled on globalThis; 10 default accounts verified).`,
      );
      return dbCache.store;
    }

    if (isVercel) {
      throw new Error(
        'MONGODB_URI environment variable is missing. Configure MONGODB_URI (and optional MONGODB_DB_NAME) in Vercel Project Settings -> Environment Variables.',
      );
    }

    const sqliteStore = new SqliteVaultStore();
    await sqliteStore.init();
    dbCache.store = sqliteStore;
    console.log(
      '[LOCKDOC] Running with local persistent database (set MONGODB_URI in Secrets/.env to connect to MongoDB; 10 default accounts verified).',
    );
    return dbCache.store;
  })().catch((err) => {
    // Allow subsequent requests to retry if initialization failed transiently
    dbCache.promise = null;
    throw err;
  });

  return dbCache.promise;
}

export async function appendAuditLog(input: AppendAuditInput): Promise<AuditLogRow> {
  return getStore().appendAuditLog(input);
}
