import {
  ServerEnv,
  ServiceAccountCredentials,
  FirestoreRestClient,
  SERVER_TIMESTAMP_SENTINEL,
  resolveServiceAccount,
  getFirebaseProjectTargets,
  getGoogleAccessToken,
  createFirebaseCustomToken,
  verifyFirebaseIdToken,
  deriveUidFromEmailServer,
  generateSaltHex,
  hashPasswordServer,
  verifyPasswordHashServer,
  hashPinServer,
  verifyPinHashServer,
  signRecoveryChallengeToken,
  verifyRecoveryChallengeToken,
  signQrLinkToken,
  verifyQrLinkToken,
  signRelaySyncToken,
  verifyRelaySyncToken,
  sha256Hex,
  constantTimeEqual,
  ServerRecoveryCodeRecord,
  normalizeRecoveryCodeServer,
  isValidRecoveryCodeFormatServer,
  generateUniqueRecoveryCodesServer,
  findMatchingRecoveryCodeServer,
} from './firebaseAdminRest.js';

import {
  COMMUNITY_CATEGORIES,
  normalizeCommunityHandle,
  validateCommunityHandleAndName,
} from '../src/data/communityCategories.js';
import {
  MENDER_PLUS_TRIAL_MS,
  createMenderPlusStorage,
  handleMenderPlusRoute,
  resolveUserMenderPlusStatus,
} from './menderPlusRouter.js';

export interface ApiRouterDeps {
  createFirestore?: (env: ServerEnv) => Promise<{
    db: FirestoreRestClient;
    sa: ServiceAccountCredentials;
    projectId: string;
  }>;
  mintCustomToken?: (sa: ServiceAccountCredentials, uid: string, claims?: Record<string, unknown>) => Promise<string>;
  verifyIdToken?: (token: string, projectId: string) => Promise<{ uid: string } | null>;
  fetchFn?: typeof fetch;
}

const DEFAULT_ALLOWED_ORIGINS = [
  'https://mender-sigma.vercel.app',
  'https://localhost',
  'http://localhost',
  'capacitor://localhost',
  'app://mender',
];

function isAllowedOrigin(origin: string, env: ServerEnv): boolean {
  if (!origin) return false;
  if (DEFAULT_ALLOWED_ORIGINS.includes(origin)) return true;
  if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/i.test(origin)) {
    return true;
  }
  if (/^https:\/\/[a-z0-9-]+\.(run\.app|web\.app|firebaseapp\.com|pages\.dev)$/i.test(origin)) {
    return true;
  }
  const extra = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return extra.includes(origin);
}

export function buildCorsHeaders(request: Request, env: ServerEnv): Record<string, string> {
  const origin = (request.headers.get('Origin') || '').trim();
  const baseHeaders: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Mender-Admin-Secret',
    Vary: 'Origin',
  };
  if (!origin) {
    return {
      ...baseHeaders,
      'Access-Control-Allow-Origin': 'https://mender-sigma.vercel.app',
    };
  }
  if (isAllowedOrigin(origin, env)) {
    return {
      ...baseHeaders,
      'Access-Control-Allow-Origin': origin,
    };
  }
  return baseHeaders;
}

const rateLimitStore = new Map<string, number[]>();

export function resetRateLimiterForTests(): void {
  rateLimitStore.clear();
}

function getClientIp(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for') || '';
  if (fwd) {
    return fwd.split(',')[0].trim().slice(0, 64) || 'unknown';
  }
  return (request.headers.get('x-real-ip') || 'unknown').trim().slice(0, 64);
}

function checkRateLimit(
  bucketKey: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const existing = (rateLimitStore.get(bucketKey) || []).filter((ts) => ts > cutoff);
  if (existing.length >= maxRequests) {
    const oldest = existing[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitStore.set(bucketKey, existing);
    return { allowed: false, retryAfterSec };
  }
  existing.push(now);
  if (rateLimitStore.size > 5000) {
    const firstKey = rateLimitStore.keys().next().value;
    if (firstKey) rateLimitStore.delete(firstKey);
  }
  rateLimitStore.set(bucketKey, existing);
  return { allowed: true, retryAfterSec: 0 };
}

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function normalizeEmailFromIdentifier(rawIdentifier: string): {
  lowered: string;
  isEmailFormat: boolean;
  normalizedEmail: string;
} {
  const lowered = rawIdentifier.trim().toLowerCase();
  const isEmailFormat = lowered.includes('@') && !lowered.startsWith('@');
  const normalizedEmail = isEmailFormat
    ? lowered
    : `${lowered.replace(/^@/, '')}@mender.app`;
  return { lowered, isEmailFormat, normalizedEmail };
}

function validateStrongPasswordServer(password: string, username?: string): string | null {
  if (!password || password.length < 8) {
    return 'Пароль должен содержать минимум 8 символов';
  }
  if (!/[a-zA-Zа-яА-ЯёЁ]/.test(password) || !/\d/.test(password)) {
    return 'Пароль должен содержать хотя бы одну букву и одну цифру';
  }
  const cleanUname = (username || '').toLowerCase().trim();
  if (cleanUname && cleanUname.length >= 3 && password.toLowerCase().includes(cleanUname)) {
    return 'Пароль слишком простой и не должен содержать ваш @username';
  }
  const weakList = ['12345678', '123456789', 'qwerty123', 'password1', 'password123', 'admin123'];
  if (weakList.includes(password.toLowerCase())) {
    return 'Этот пароль слишком распространён и небезопасен! Выберите более сложную комбинацию.';
  }
  return null;
}

async function getAdminContext(env: ServerEnv, deps?: ApiRouterDeps) {
  if (deps?.createFirestore) {
    return deps.createFirestore(env);
  }
  const sa = resolveServiceAccount(env);
  const { projectId, databaseId } = getFirebaseProjectTargets(env, sa);
  const accessToken = await getGoogleAccessToken(sa);
  const db = new FirestoreRestClient(projectId, databaseId, accessToken);
  return { db, sa, projectId };
}

async function findAccountByIdentifierServer(
  db: FirestoreRestClient,
  rawIdentifier: string
): Promise<{
  uid: string;
  normalizedEmail: string;
  pubDoc: Record<string, any> | null;
  privDoc: Record<string, any> | null;
}> {
  const { lowered, normalizedEmail } = normalizeEmailFromIdentifier(rawIdentifier);
  let uid = await deriveUidFromEmailServer(normalizedEmail);

  let [pubDoc, privDoc] = await Promise.all([
    db.getDoc(`users/${uid}`),
    db.getDoc(`users_private/${uid}`),
  ]);

  if (!pubDoc) {
    const cleanUsernameQuery = lowered.replace(/^@/, '').trim();
    const byUsername = await db.runStructuredQuery('users', 'username', 'EQUAL', cleanUsernameQuery, 5);
    let matchedUser: Record<string, any> | null = byUsername[0] || null;

    if (!matchedUser) {
      const allUsers = await db.runStructuredQuery(
        'users',
        'status',
        'IN',
        ['online', 'offline', 'busy'],
        300
      );
      matchedUser =
        allUsers.find(u => u.username && String(u.username).toLowerCase() === cleanUsernameQuery) ||
        allUsers.find(u => u.displayName && String(u.displayName).trim().toLowerCase() === lowered) ||
        null;

      if (!matchedUser && cleanUsernameQuery.length >= 2) {
        matchedUser =
          allUsers.find(
            u =>
              String(u.username || '').toLowerCase() === cleanUsernameQuery ||
              String(u.displayName || '').trim().toLowerCase().split(/\s+/).includes(lowered) ||
              String(u.displayName || '').trim().toLowerCase().includes(lowered)
          ) || null;
      }
    }

    if (matchedUser?.uid) {
      uid = String(matchedUser.uid);
      [pubDoc, privDoc] = await Promise.all([
        db.getDoc(`users/${uid}`),
        db.getDoc(`users_private/${uid}`),
      ]);
    }
  }

  return { uid, normalizedEmail, pubDoc, privDoc };
}

async function listSubcollectionDocsSafe(
  db: FirestoreRestClient,
  parentDocPath: string,
  collectionId: string,
  limit = 100
): Promise<Array<{ id: string; data: Record<string, any> }>> {
  if (typeof (db as any).listSubcollectionDocs === 'function') {
    return (db as any).listSubcollectionDocs(parentDocPath, collectionId, limit);
  }
  const rows = await db.runStructuredQuery(`${parentDocPath}/${collectionId}`, undefined, undefined, undefined, limit);
  return rows.map((data, idx) => ({
    id: String(data.sessionId || data.requestId || `doc_${idx}`),
    data,
  }));
}

async function findAccountByUsernameAndSecondaryServer(
  db: FirestoreRestClient,
  rawUsername: string,
  secondary: { email?: string; displayName?: string; secondaryValue?: string }
): Promise<{
  uid: string;
  username: string;
  email: string;
  displayName: string;
  matchedBy: 'email' | 'displayName';
  pubDoc: Record<string, any> | null;
  privDoc: Record<string, any> | null;
  mismatchReason?: 'invalid_input' | 'not_found';
}> {
  const cleanUsername = String(rawUsername || '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();

  const rawEmail = String(secondary.email || '').trim();
  const rawDisplayName = String(secondary.displayName || '').trim();
  const rawSecondary = String(secondary.secondaryValue || '').trim();

  let cleanEmail = rawEmail.toLowerCase();
  let cleanDisplayName = rawDisplayName.toLowerCase();
  if (!cleanEmail && !cleanDisplayName && rawSecondary) {
    if (rawSecondary.includes('@')) {
      cleanEmail = rawSecondary.toLowerCase();
    } else {
      cleanDisplayName = rawSecondary.toLowerCase();
    }
  }

  // Strictly forbid recovery by displayName or username alone — BOTH @username AND (email OR displayName) are required.
  const usernameLooksValid = /^[a-z0-9_]{3,40}$/.test(cleanUsername);
  const emailLooksValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail);
  const nameLooksValid = cleanDisplayName.length >= 2 && cleanDisplayName.length <= 80;

  if (!usernameLooksValid || (!emailLooksValid && !nameLooksValid)) {
    return {
      uid: '',
      username: cleanUsername,
      email: cleanEmail,
      displayName: rawDisplayName,
      matchedBy: emailLooksValid ? 'email' : 'displayName',
      pubDoc: null,
      privDoc: null,
      mismatchReason: 'invalid_input',
    };
  }

  let uid = '';
  let pubDoc: Record<string, any> | null = null;
  let privDoc: Record<string, any> | null = null;

  if (emailLooksValid) {
    uid = await deriveUidFromEmailServer(cleanEmail);
    [pubDoc, privDoc] = await Promise.all([
      db.getDoc(`users/${uid}`),
      db.getDoc(`users_private/${uid}`),
    ]);
  }

  if (!pubDoc || !privDoc) {
    const byUsername = await db.runStructuredQuery('users', 'username', 'EQUAL', cleanUsername, 5);
    const matched = byUsername.find(
      u => String(u.username || '').trim().toLowerCase() === cleanUsername
    );
    if (matched?.uid) {
      uid = String(matched.uid);
      [pubDoc, privDoc] = await Promise.all([
        db.getDoc(`users/${uid}`),
        db.getDoc(`users_private/${uid}`),
      ]);
    }
  }

  if (!pubDoc || !privDoc) {
    return {
      uid: '',
      username: cleanUsername,
      email: cleanEmail,
      displayName: rawDisplayName,
      matchedBy: emailLooksValid ? 'email' : 'displayName',
      pubDoc: null,
      privDoc: null,
      mismatchReason: 'not_found',
    };
  }

  const storedUsername = String(pubDoc.username || '').trim().toLowerCase();
  const storedEmail = String(privDoc.email || '').trim().toLowerCase();
  const storedDisplayName = String(pubDoc.displayName || '').trim().toLowerCase();

  if (storedUsername !== cleanUsername) {
    return {
      uid: '',
      username: cleanUsername,
      email: cleanEmail,
      displayName: rawDisplayName,
      matchedBy: emailLooksValid ? 'email' : 'displayName',
      pubDoc: null,
      privDoc: null,
      mismatchReason: 'not_found',
    };
  }

  if (emailLooksValid && storedEmail !== cleanEmail) {
    return {
      uid: '',
      username: cleanUsername,
      email: cleanEmail,
      displayName: rawDisplayName,
      matchedBy: 'email',
      pubDoc: null,
      privDoc: null,
      mismatchReason: 'not_found',
    };
  }

  if (!emailLooksValid && nameLooksValid && storedDisplayName !== cleanDisplayName) {
    return {
      uid: '',
      username: cleanUsername,
      email: storedEmail,
      displayName: rawDisplayName,
      matchedBy: 'displayName',
      pubDoc: null,
      privDoc: null,
      mismatchReason: 'not_found',
    };
  }

  return {
    uid,
    username: storedUsername,
    email: storedEmail,
    displayName: String(pubDoc.displayName || ''),
    matchedBy: emailLooksValid ? 'email' : 'displayName',
    pubDoc,
    privDoc,
  };
}

const RECOVERY_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const RECOVERY_MAX_ATTEMPTS = 5;
const RECOVERY_LOCKOUT_MS = 15 * 60 * 1000;

interface RelayRecoveryChallenge {
  challengeId: string;
  uid: string;
  username: string;
  email: string;
  recoverySecretHash: string;
  status: 'pending' | 'approved' | 'rejected' | 'consumed' | 'expired' | 'locked';
  verifiedMethod?: 'trusted_device' | 'recovery_code';
  verifiedCodeId?: string;
  eligibleSessionIds: string[];
  approvedSessionId?: string;
  approvedDevice?: string;
  rejectedDevice?: string;
  requesterDevice: string;
  attempts: number;
  maxAttempts: number;
  consumed: boolean;
  expiresAtMs: number;
  createdAtMs: number;
  updatedAtMs: number;
  respondedAtMs?: number;
  consumedAtMs?: number;
}

interface RelayRecoveryLockout {
  uid: string;
  attempts: number;
  lockedUntilMs: number;
  updatedAtMs: number;
}

interface RelaySyncedAccount {
  uid: string;
  username: string;
  email: string;
  displayName: string;
  avatarUrl: string;
  recoveryCodes: ServerRecoveryCodeRecord[];
  activeSessionIds: string[];
  sessionsRevokedBeforeMs: number;
  latestRecoverySessionId?: string;
  updatedAtMs: number;
}

type RecoveryBackendContext =
  | {
      mode: 'admin';
      db: FirestoreRestClient;
      sa: ServiceAccountCredentials;
      projectId: string;
      hmacSecret: string;
    }
  | {
      mode: 'relay';
      challenges: Map<string, RelayRecoveryChallenge>;
      lockouts: Map<string, RelayRecoveryLockout>;
      accounts: Map<string, RelaySyncedAccount>;
      projectId: string;
      hmacSecret: string;
    };

function getRelayRecoveryChallenges(): Map<string, RelayRecoveryChallenge> {
  const g = globalThis as unknown as { __menderRecoveryChallenges?: Map<string, RelayRecoveryChallenge> };
  if (!g.__menderRecoveryChallenges) g.__menderRecoveryChallenges = new Map();
  return g.__menderRecoveryChallenges;
}

function getRelayRecoveryLockouts(): Map<string, RelayRecoveryLockout> {
  const g = globalThis as unknown as { __menderRecoveryLockouts?: Map<string, RelayRecoveryLockout> };
  if (!g.__menderRecoveryLockouts) g.__menderRecoveryLockouts = new Map();
  return g.__menderRecoveryLockouts;
}

function getRelaySyncedAccounts(): Map<string, RelaySyncedAccount> {
  const g = globalThis as unknown as { __menderRelaySyncedAccounts?: Map<string, RelaySyncedAccount> };
  if (!g.__menderRelaySyncedAccounts) g.__menderRelaySyncedAccounts = new Map();
  return g.__menderRelaySyncedAccounts;
}

async function resolveRecoveryBackendContext(
  env: ServerEnv,
  deps?: ApiRouterDeps
): Promise<RecoveryBackendContext> {
  try {
    const admin = await getAdminContext(env, deps);
    return {
      mode: 'admin',
      db: admin.db,
      sa: admin.sa,
      projectId: admin.projectId,
      hmacSecret: getRecoverySecret(env, admin.sa),
    };
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (!deps?.createFirestore && msg.includes('SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED')) {
      return {
        mode: 'relay',
        challenges: getRelayRecoveryChallenges(),
        lockouts: getRelayRecoveryLockouts(),
        accounts: getRelaySyncedAccounts(),
        projectId: env.FIREBASE_PROJECT_ID || getFirebaseProjectTargets(env).projectId,
        hmacSecret: getFallbackQrRelaySecret(env),
      };
    }
    throw err;
  }
}

function getRecoverySecret(env: ServerEnv, sa: ServiceAccountCredentials): string {
  return env.AUTH_CHALLENGE_SECRET || `${sa.private_key}:mender_recovery_hmac_v1`;
}

interface RelayQrProfileSnapshot {
  uid: string;
  displayName: string;
  username: string;
  avatarUrl: string;
  bio: string;
  status: 'online' | 'offline' | 'busy';
  email: string;
  phone: string;
  pinHash: string;
  pinSalt: string;
  twoFactorEnabled: boolean;
  qr6CodeEnabled: boolean;
  darkMode: boolean;
  notificationsEnabled: boolean;
  soundEnabled: boolean;
}

interface RelayQrSession {
  sessionId: string;
  status: 'pending' | 'scanned' | 'awaiting_code' | 'approved' | 'consumed' | 'cancelled' | 'expired';
  deviceName: string;
  desktopSecretHash: string;
  qrNonceHash: string;
  qrCodeHash?: string;
  qrCodeAttempts?: number;
  scannedByUid: string;
  approvedUid: string;
  expiresAtMs: number;
  createdAtMs: number;
  scannedAtMs?: number;
  approvedAtMs?: number;
  consumedAtMs?: number;
  cancelledAtMs?: number;
  sessionProfile?: RelayQrProfileSnapshot;
}

type QrBackendContext =
  | {
      mode: 'admin';
      db: FirestoreRestClient;
      sa: ServiceAccountCredentials;
      projectId: string;
      hmacSecret: string;
    }
  | {
      mode: 'relay';
      store: Map<string, RelayQrSession>;
      projectId: string;
      hmacSecret: string;
    };

function getRelayQrStore(): Map<string, RelayQrSession> {
  const g = globalThis as unknown as { __menderQrRelayStore?: Map<string, RelayQrSession> };
  if (!g.__menderQrRelayStore) {
    g.__menderQrRelayStore = new Map<string, RelayQrSession>();
  }
  return g.__menderQrRelayStore;
}

function getFallbackQrRelaySecret(env: ServerEnv): string {
  if (env.AUTH_CHALLENGE_SECRET) {
    return env.AUTH_CHALLENGE_SECRET;
  }
  const g = globalThis as unknown as { __menderQrRelaySecret?: string };
  if (!g.__menderQrRelaySecret) {
    g.__menderQrRelaySecret = generateSaltHex(32);
  }
  return g.__menderQrRelaySecret;
}

function pruneExpiredRelaySessions(store: Map<string, RelayQrSession>, nowMs: number): void {
  const cutoffMs = nowMs - 10 * 60 * 1000;
  for (const [sid, rec] of store.entries()) {
    if (rec.expiresAtMs < cutoffMs) {
      store.delete(sid);
    }
  }
}

async function resolveQrBackendContext(
  env: ServerEnv,
  deps?: ApiRouterDeps
): Promise<QrBackendContext> {
  try {
    const admin = await getAdminContext(env, deps);
    return {
      mode: 'admin',
      db: admin.db,
      sa: admin.sa,
      projectId: admin.projectId,
      hmacSecret: getRecoverySecret(env, admin.sa),
    };
  } catch (err: any) {
    const msg = String(err?.message || '');
    if (!deps?.createFirestore && msg.includes('SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED')) {
      return {
        mode: 'relay',
        store: getRelayQrStore(),
        projectId: env.FIREBASE_PROJECT_ID || getFirebaseProjectTargets(env).projectId,
        hmacSecret: getFallbackQrRelaySecret(env),
      };
    }
    throw err;
  }
}

function sanitizeRelayProfile(raw: unknown, verifiedUid: string): RelayQrProfileSnapshot {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
  const cleanName = String(src.displayName || 'Пользователь Mender')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 80) || 'Пользователь Mender';
  const cleanUsername = String(src.username || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '_')
    .slice(0, 40) || `user_${verifiedUid.slice(0, 6)}`;
  const rawAvatar = typeof src.avatarUrl === 'string' ? src.avatarUrl.trim() : '';
  const safeAvatar =
    rawAvatar.startsWith('https://') || rawAvatar.startsWith('http://') || rawAvatar.startsWith('/') || rawAvatar.startsWith('data:image/')
      ? rawAvatar.slice(0, 150000)
      : `https://ui-avatars.com/api/?name=${encodeURIComponent(cleanName)}&background=0077FF&color=fff&bold=true`;
  const cleanEmail = String(src.email || '').trim().slice(0, 254);
  const cleanPhone = String(src.phone || '').trim().slice(0, 32);
  const cleanBio = String(src.bio || 'Привет! Я на связи в Mender.').trim().slice(0, 300);
  const rawStatus = src.status === 'busy' || src.status === 'offline' ? src.status : 'online';
  const pinHash =
    typeof src.pinHash === 'string' && /^(?:pbkdf2_v3\$)?[a-f0-9]{64,128}$/i.test(src.pinHash)
      ? src.pinHash
      : '';
  const pinSalt = typeof src.pinSalt === 'string' && /^[a-f0-9]{16,64}$/i.test(src.pinSalt) ? src.pinSalt : '';

  return {
    uid: verifiedUid,
    displayName: cleanName,
    username: cleanUsername,
    avatarUrl: safeAvatar,
    bio: cleanBio,
    status: rawStatus,
    email: cleanEmail,
    phone: cleanPhone,
    pinHash,
    pinSalt,
    twoFactorEnabled: Boolean((src.twoFactorEnabled !== false) && pinHash && pinSalt),
    qr6CodeEnabled: Boolean(src.qr6CodeEnabled),
    darkMode: Boolean(src.darkMode),
    notificationsEnabled: src.notificationsEnabled !== false,
    soundEnabled: src.soundEnabled !== false,
  };
}

const QR_LINK_TTL_MS = 2 * 60 * 1000; // 120 seconds short-lived single-use window
const QR_LINK_ALLOWED_CLOCK_SKEW_MS = 5 * 1000;
const QR_CODE_MAX_ATTEMPTS = 5;
const QR_CODE_MIN_WINDOW_MS = 90 * 1000;

function generate6DigitQrCode(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

interface ServerChatPrefSyncItem {
  isPinned?: boolean;
  isMuted?: boolean;
  isArchived?: boolean;
  isHidden?: boolean;
  hasLeft?: boolean;
  clearedAtMs?: number;
  updatedAtMs?: number;
}

interface ServerDraftSyncItem {
  text: string;
  updatedAtMs: number;
}

interface ServerUserSyncState {
  uid: string;
  updatedAtMs: number;
  autoSyncEnabled?: boolean;
  chatPrefs: Record<string, ServerChatPrefSyncItem>;
  drafts: Record<string, ServerDraftSyncItem>;
  chatsSnapshot: Record<string, Record<string, any>>;
  foldersSnapshot: Array<Record<string, any>>;
  recentMessagesByChat: Record<string, Array<Record<string, any>>>;
  pendingRelayMessages: Array<Record<string, any>>;
}

function createEmptyUserSyncState(uid: string): ServerUserSyncState {
  return {
    uid,
    updatedAtMs: 0,
    chatPrefs: {},
    drafts: {},
    chatsSnapshot: {},
    foldersSnapshot: [],
    recentMessagesByChat: {},
    pendingRelayMessages: [],
  };
}

function getNodeFsSafe(): {
  existsSync: (p: string) => boolean;
  readFileSync: (p: string, enc: string) => string;
  writeFileSync: (p: string, data: string, enc: string) => void;
} | null {
  try {
    const proc = (globalThis as any).process;
    if (proc?.versions?.node && typeof proc.getBuiltinModule === 'function') {
      return proc.getBuiltinModule('node:fs') || null;
    }
  } catch {
    // ignore in Edge/Cloudflare Workers
  }
  return null;
}

function getNodeSyncFilePath(): string | null {
  try {
    const proc = (globalThis as any).process;
    if (proc?.versions?.node && typeof proc.cwd === 'function') {
      const p = proc.getBuiltinModule?.('node:path');
      if (p?.resolve) return p.resolve(proc.cwd(), '.mender-server-sync.json');
      return `${proc.cwd()}/.mender-server-sync.json`;
    }
  } catch {
    // ignore
  }
  return null;
}

function getUserSyncStore(): Map<string, ServerUserSyncState> {
  const g = globalThis as unknown as {
    __menderUserSyncStore?: Map<string, ServerUserSyncState>;
    __menderUserSyncLoadedFromDisk?: boolean;
  };
  if (!g.__menderUserSyncStore) {
    g.__menderUserSyncStore = new Map<string, ServerUserSyncState>();
  }
  if (!g.__menderUserSyncLoadedFromDisk) {
    g.__menderUserSyncLoadedFromDisk = true;
    const nodeFs = getNodeFsSafe();
    const syncPath = getNodeSyncFilePath();
    if (nodeFs && syncPath && nodeFs.existsSync(syncPath)) {
      try {
        const raw = nodeFs.readFileSync(syncPath, 'utf8');
        const parsed = JSON.parse(raw) as Record<string, ServerUserSyncState>;
        if (parsed && typeof parsed === 'object') {
          for (const [uid, st] of Object.entries(parsed)) {
            if (/^[a-zA-Z0-9_-]{3,128}$/.test(uid) && st && typeof st === 'object') {
              g.__menderUserSyncStore.set(uid, {
                ...createEmptyUserSyncState(uid),
                ...st,
                uid,
              });
            }
          }
        }
      } catch {
        // ignore corrupted disk backup
      }
    }
  }
  return g.__menderUserSyncStore;
}

function persistUserSyncStoreToDisk(): void {
  const nodeFs = getNodeFsSafe();
  const syncPath = getNodeSyncFilePath();
  if (!nodeFs || !syncPath) return;
  try {
    const store = getUserSyncStore();
    const out: Record<string, ServerUserSyncState> = {};
    let count = 0;
    for (const [uid, st] of store.entries()) {
      if (count >= 200) break;
      out[uid] = st;
      count += 1;
    }
    nodeFs.writeFileSync(syncPath, JSON.stringify(out), 'utf8');
  } catch {
    // ignore disk write failures
  }
}

async function authenticateSyncUser(
  request: Request,
  env: ServerEnv,
  deps?: ApiRouterDeps
): Promise<{ uid: string; authMode: 'firebase_id_token' | 'session_relay' } | null> {
  const authHeader = request.headers.get('Authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!bearerToken) return null;

  if (bearerToken.startsWith('relay.')) {
    const rawRelayToken = bearerToken.slice(6).trim();
    if (!rawRelayToken) return null;
    const secretsToCheck = new Set<string>();
    secretsToCheck.add(getFallbackQrRelaySecret(env));
    if (env.AUTH_CHALLENGE_SECRET) secretsToCheck.add(env.AUTH_CHALLENGE_SECRET);
    try {
      const sa = resolveServiceAccount(env);
      secretsToCheck.add(getRecoverySecret(env, sa));
    } catch {
      // ignore if SA unset
    }
    for (const secret of secretsToCheck) {
      const verifiedRelay = await verifyRelaySyncToken(rawRelayToken, secret);
      if (verifiedRelay?.uid) {
        return { uid: verifiedRelay.uid, authMode: 'session_relay' };
      }
    }
    return null;
  }

  const saTargets = getFirebaseProjectTargets(env);
  const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
  const verified = await verifier(bearerToken, saTargets.projectId);
  if (!verified?.uid) return null;
  return { uid: verified.uid, authMode: 'firebase_id_token' };
}

function mergeIncomingUserSyncState(
  existing: ServerUserSyncState,
  uid: string,
  body: Record<string, any>
): ServerUserSyncState {
  const nowMs = Date.now();
  const next: ServerUserSyncState = {
    uid,
    updatedAtMs: nowMs,
    autoSyncEnabled:
      typeof body.autoSyncEnabled === 'boolean'
        ? body.autoSyncEnabled
        : existing.autoSyncEnabled,
    chatPrefs: { ...(existing.chatPrefs || {}) },
    drafts: { ...(existing.drafts || {}) },
    chatsSnapshot: { ...(existing.chatsSnapshot || {}) },
    foldersSnapshot: Array.isArray(existing.foldersSnapshot) ? [...existing.foldersSnapshot] : [],
    recentMessagesByChat: { ...(existing.recentMessagesByChat || {}) },
    pendingRelayMessages: Array.isArray(existing.pendingRelayMessages)
      ? [...existing.pendingRelayMessages]
      : [],
  };

  if (body.chatPrefs && typeof body.chatPrefs === 'object' && !Array.isArray(body.chatPrefs)) {
    for (const [chatId, rawPref] of Object.entries(body.chatPrefs as Record<string, any>).slice(0, 150)) {
      if (!/^[a-zA-Z0-9_-]{3,200}$/.test(chatId) || !rawPref || typeof rawPref !== 'object') continue;
      const cur = next.chatPrefs[chatId];
      const incTs = Number(rawPref.updatedAtMs || nowMs);
      const curTs = Number(cur?.updatedAtMs || 0);
      if (!cur || incTs >= curTs) {
        next.chatPrefs[chatId] = {
          ...(cur || {}),
          ...(typeof rawPref.isPinned === 'boolean' ? { isPinned: rawPref.isPinned } : {}),
          ...(typeof rawPref.isMuted === 'boolean' ? { isMuted: rawPref.isMuted } : {}),
          ...(typeof rawPref.isArchived === 'boolean' ? { isArchived: rawPref.isArchived } : {}),
          ...(typeof rawPref.isHidden === 'boolean' ? { isHidden: rawPref.isHidden } : {}),
          ...(typeof rawPref.hasLeft === 'boolean' ? { hasLeft: rawPref.hasLeft } : {}),
          ...(typeof rawPref.clearedAtMs === 'number' && Number.isFinite(rawPref.clearedAtMs)
            ? { clearedAtMs: rawPref.clearedAtMs }
            : {}),
          updatedAtMs: incTs,
        };
      }
    }
  }

  if (body.drafts && typeof body.drafts === 'object' && !Array.isArray(body.drafts)) {
    for (const [chatId, rawDraft] of Object.entries(body.drafts as Record<string, any>).slice(0, 120)) {
      if (!/^[a-zA-Z0-9_-]{3,200}$/.test(chatId)) continue;
      const draftText =
        typeof rawDraft === 'string'
          ? rawDraft.slice(0, 4000)
          : rawDraft && typeof rawDraft === 'object' && typeof rawDraft.text === 'string'
          ? rawDraft.text.slice(0, 4000)
          : null;
      if (draftText === null) continue;
      const incTs =
        rawDraft && typeof rawDraft === 'object' && typeof rawDraft.updatedAtMs === 'number'
          ? rawDraft.updatedAtMs
          : nowMs;
      const cur = next.drafts[chatId];
      if (!cur || incTs >= cur.updatedAtMs) {
        next.drafts[chatId] = { text: draftText, updatedAtMs: incTs };
      }
    }
  }

  if (body.chatsSnapshot && typeof body.chatsSnapshot === 'object' && !Array.isArray(body.chatsSnapshot)) {
    for (const [chatId, rawChat] of Object.entries(body.chatsSnapshot as Record<string, any>).slice(0, 80)) {
      if (!/^[a-zA-Z0-9_-]{3,200}$/.test(chatId) || !rawChat || typeof rawChat !== 'object') continue;
      const cur = next.chatsSnapshot[chatId];
      const curSec = Number(cur?.updatedAt?.seconds || cur?.createdAt?.seconds || 0);
      const incSec = Number(rawChat?.updatedAt?.seconds || rawChat?.createdAt?.seconds || 0);
      if (!cur || incSec >= curSec) {
        next.chatsSnapshot[chatId] = { ...rawChat, chatId };
      }
    }
    const chatEntries = Object.entries(next.chatsSnapshot);
    if (chatEntries.length > 80) {
      chatEntries.sort(
        (a, b) =>
          Number(b[1]?.updatedAt?.seconds || b[1]?.createdAt?.seconds || 0) -
          Number(a[1]?.updatedAt?.seconds || a[1]?.createdAt?.seconds || 0)
      );
      next.chatsSnapshot = Object.fromEntries(chatEntries.slice(0, 80));
    }
  }

  if (Array.isArray(body.foldersSnapshot)) {
    next.foldersSnapshot = body.foldersSnapshot
      .filter((f: any) => f && typeof f === 'object' && typeof f.folderId === 'string')
      .slice(0, 50);
  }

  if (
    body.recentMessagesByChat &&
    typeof body.recentMessagesByChat === 'object' &&
    !Array.isArray(body.recentMessagesByChat)
  ) {
    for (const [chatId, rawList] of Object.entries(
      body.recentMessagesByChat as Record<string, any>
    ).slice(0, 40)) {
      if (!/^[a-zA-Z0-9_-]{3,200}$/.test(chatId) || !Array.isArray(rawList)) continue;
      const mergedMap = new Map<string, Record<string, any>>();
      for (const m of next.recentMessagesByChat[chatId] || []) {
        if (m && typeof m.messageId === 'string') mergedMap.set(m.messageId, m);
      }
      for (const m of rawList) {
        if (m && typeof m === 'object' && typeof m.messageId === 'string') {
          mergedMap.set(m.messageId, m);
        }
      }
      const sorted = Array.from(mergedMap.values())
        .sort(
          (a, b) =>
            Number(a?.createdAt?.seconds || 0) - Number(b?.createdAt?.seconds || 0)
        )
        .slice(-50);
      next.recentMessagesByChat[chatId] = sorted;
    }
    const msgKeys = Object.keys(next.recentMessagesByChat);
    if (msgKeys.length > 40) {
      for (const dropKey of msgKeys.slice(0, msgKeys.length - 40)) {
        delete next.recentMessagesByChat[dropKey];
      }
    }
  }

  if (Array.isArray(body.ackedRelayMessageIds) && body.ackedRelayMessageIds.length > 0) {
    const ackedSet = new Set(body.ackedRelayMessageIds.map((id: unknown) => String(id || '').trim()));
    next.pendingRelayMessages = next.pendingRelayMessages.filter(
      m => !ackedSet.has(String(m?.messageId || ''))
    );
  }

  if (Array.isArray(body.pendingRelayMessages) && body.pendingRelayMessages.length > 0) {
    const byMsgId = new Map<string, Record<string, any>>();
    for (const m of next.pendingRelayMessages) {
      if (m && typeof m.messageId === 'string') byMsgId.set(m.messageId, m);
    }
    for (const rawItem of body.pendingRelayMessages.slice(0, 40)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const msgId = String(rawItem.messageId || '').trim();
      const chatId = String(rawItem.chatId || '').trim();
      if (!/^[a-zA-Z0-9_-]{3,200}$/.test(msgId) || !/^[a-zA-Z0-9_-]{3,200}$/.test(chatId)) continue;
      byMsgId.set(msgId, {
        ...rawItem,
        messageId: msgId,
        chatId,
        senderId: uid,
      });
    }
    next.pendingRelayMessages = Array.from(byMsgId.values()).slice(-100);
  }

  return next;
}

async function ensureAndSendSecurityBotMessage(
  db: FirestoreRestClient,
  uid: string,
  content: string,
  lastPreviewText: string,
  msgPrefix = 'msg_sec'
): Promise<string | null> {
  if (!uid) return null;
  try {
    const secChatId = `chat_system_security_${uid}`;
    const preview = lastPreviewText.slice(0, 500);
    const chatDoc = await db.getDoc(`chats/${secChatId}`);
    if (!chatDoc) {
      await db.setDoc(`chats/${secChatId}`, {
        chatId: secChatId,
        type: 'direct',
        visibility: 'private',
        name: 'Mender Безопасность',
        description: 'Системные уведомления о безопасности, новых входах и защите аккаунта',
        avatarUrl: '/icon.svg',
        ownerId: uid,
        peerUserId: 'mender_security_bot',
        membersCount: 2,
        lastMessageText: preview,
        lastMessageType: 'text',
        lastMessageSenderId: 'mender_security_bot',
        createdAt: SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      });
      await db.setDoc(`chats/${secChatId}/members/${uid}`, {
        chatId: secChatId,
        userId: uid,
        role: 'owner',
        displayName: 'Вы',
        avatarUrl: '',
        joinedAt: SERVER_TIMESTAMP_SENTINEL,
      });
    } else {
      await db.setDoc(
        `chats/${secChatId}`,
        {
          lastMessageText: preview,
          lastMessageType: 'text',
          lastMessageSenderId: 'mender_security_bot',
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['lastMessageText', 'lastMessageType', 'lastMessageSenderId', 'updatedAt']
      );
    }

    const existingSecMem = await db.getDoc(`users/${uid}/memberships/${secChatId}`);
    if (!existingSecMem) {
      await db.setDoc(
        `users/${uid}/memberships/${secChatId}`,
        {
          userId: uid,
          chatId: secChatId,
          role: 'owner',
          isPinned: true,
          isMuted: false,
          joinedAt: SERVER_TIMESTAMP_SENTINEL,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['userId', 'chatId', 'role', 'isPinned', 'isMuted', 'joinedAt', 'updatedAt']
      );
    } else {
      await db.setDoc(
        `users/${uid}/memberships/${secChatId}`,
        {
          userId: uid,
          chatId: secChatId,
          role: 'owner',
          isHidden: false,
          hasLeft: false,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['userId', 'chatId', 'role', 'isHidden', 'hasLeft', 'updatedAt']
      );
    }

    const msgId = `${msgPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    await db.setDoc(`chats/${secChatId}/messages/${msgId}`, {
      messageId: msgId,
      chatId: secChatId,
      senderId: 'mender_security_bot',
      senderName: 'Mender Безопасность',
      senderAvatar: '/icon.svg',
      recipientId: uid,
      chatVisibility: 'private',
      type: 'text',
      content,
      mediaUrl: '',
      duration: 0,
      status: 'delivered',
      likesCount: 0,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    });
    return msgId;
  } catch {
    return null;
  }
}

async function ensureAndSendChannelsBotMessage(params: {
  db: FirestoreRestClient;
  recipientUid: string;
  content: string;
  lastPreviewText?: string;
  msgPrefix?: string;
  transferId?: string;
  transferChatId?: string;
  transferChatName?: string;
  transferChatType?: 'group' | 'channel';
  transferFromOwnerId?: string;
  transferTargetAdminUid?: string;
  transferExpiresAtMs?: number;
}): Promise<void> {
  const {
    db,
    recipientUid,
    content,
    lastPreviewText,
    msgPrefix = 'msg_chbot',
    transferId,
    transferChatId,
    transferChatName,
    transferChatType,
    transferFromOwnerId,
    transferTargetAdminUid,
    transferExpiresAtMs,
  } = params;
  if (!recipientUid) return;
  const botChatId = `chat_system_channels_${recipientUid}`;
  const preview = (lastPreviewText || content.split('\n')[0] || 'Управление каналами и группами').slice(0, 500);
  try {
    const existingChat = await db.getDoc(`chats/${botChatId}`);
    if (!existingChat) {
      await db.setDoc(`chats/${botChatId}`, {
        chatId: botChatId,
        type: 'direct',
        visibility: 'private',
        name: 'Управление каналами и группами',
        description: 'Системные уведомления и передача прав владельца каналов и групп',
        avatarUrl: '/icon.svg',
        ownerId: recipientUid,
        peerUserId: 'mender_channels_bot',
        membersCount: 2,
        lastMessageText: preview,
        lastMessageType: 'text',
        lastMessageSenderId: 'mender_channels_bot',
        activeTransferId: transferId || '',
        createdAt: SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      });
      await db.setDoc(`chats/${botChatId}/members/${recipientUid}`, {
        chatId: botChatId,
        userId: recipientUid,
        role: 'owner',
        displayName: 'Вы',
        avatarUrl: '',
        joinedAt: SERVER_TIMESTAMP_SENTINEL,
      });
    } else {
      await db.setDoc(
        `chats/${botChatId}`,
        {
          lastMessageText: preview,
          lastMessageType: 'text',
          lastMessageSenderId: 'mender_channels_bot',
          activeTransferId: transferId || '',
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['lastMessageText', 'lastMessageType', 'lastMessageSenderId', 'activeTransferId', 'updatedAt']
      );
    }

    const existingChMem = await db.getDoc(`users/${recipientUid}/memberships/${botChatId}`);
    if (!existingChMem) {
      await db.setDoc(
        `users/${recipientUid}/memberships/${botChatId}`,
        {
          userId: recipientUid,
          chatId: botChatId,
          role: 'owner',
          isPinned: true,
          isMuted: false,
          joinedAt: SERVER_TIMESTAMP_SENTINEL,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['userId', 'chatId', 'role', 'isPinned', 'isMuted', 'joinedAt', 'updatedAt']
      );
    } else {
      await db.setDoc(
        `users/${recipientUid}/memberships/${botChatId}`,
        {
          userId: recipientUid,
          chatId: botChatId,
          role: 'owner',
          isHidden: false,
          hasLeft: false,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['userId', 'chatId', 'role', 'isHidden', 'hasLeft', 'updatedAt']
      );
    }

    const msgId = `${msgPrefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const msgPayload: Record<string, unknown> = {
      messageId: msgId,
      chatId: botChatId,
      senderId: 'mender_channels_bot',
      senderName: 'Управление каналами и группами',
      senderAvatar: '/icon.svg',
      recipientId: recipientUid,
      chatVisibility: 'private',
      type: 'text',
      content,
      mediaUrl: '',
      duration: 0,
      status: 'delivered',
      likesCount: 0,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };
    if (transferId) msgPayload.transferId = transferId;
    if (transferChatId) msgPayload.transferChatId = transferChatId;
    if (transferChatName) msgPayload.transferChatName = transferChatName;
    if (transferChatType) msgPayload.transferChatType = transferChatType;
    if (transferFromOwnerId) msgPayload.transferFromOwnerId = transferFromOwnerId;
    if (transferTargetAdminUid) msgPayload.transferTargetAdminUid = transferTargetAdminUid;
    if (typeof transferExpiresAtMs === 'number' && transferExpiresAtMs > 0) {
      msgPayload.transferExpiresAtMs = Math.round(transferExpiresAtMs);
    }
    await db.setDoc(`chats/${botChatId}/messages/${msgId}`, msgPayload);
  } catch {
    // non-fatal
  }
}

async function listEligibleAdminMembers(
  db: FirestoreRestClient,
  chatId: string,
  ownerId: string,
  excludedIds: Set<string> = new Set()
): Promise<Array<{ userId: string; displayName: string; avatarUrl: string; role: string }>> {
  const members = await listSubcollectionDocsSafe(db, `chats/${chatId}`, 'members', 200).catch(() => []);
  return members
    .map(m => ({
      userId: String(m.data.userId || m.id || ''),
      displayName: String(m.data.displayName || 'Администратор'),
      avatarUrl: String(m.data.avatarUrl || ''),
      role: String(m.data.role || 'member'),
    }))
    .filter(m => m.userId && m.userId !== ownerId && m.role === 'admin' && !excludedIds.has(m.userId));
}

async function listChatStaffIds(
  db: FirestoreRestClient,
  chatId: string,
  ownerId: string
): Promise<string[]> {
  const members = await listSubcollectionDocsSafe(db, `chats/${chatId}`, 'members', 200).catch(() => []);
  const staff = members
    .map(m => ({
      userId: String(m.data.userId || m.id || ''),
      role: String(m.data.role || 'member'),
    }))
    .filter(m => m.userId && ['owner', 'admin', 'moderator'].includes(m.role))
    .map(m => m.userId);
  return Array.from(new Set([ownerId, ...staff].filter(Boolean))).slice(0, 50);
}

async function expireTransferIfOverdue(params: {
  db: FirestoreRestClient;
  transferId: string;
  transferMeta: { data: Record<string, any>; updateTime?: string };
  chatMeta?: { data: Record<string, any>; updateTime?: string } | null;
  nowMs: number;
}): Promise<{
  expired: boolean;
  transfer: Record<string, any>;
  remainingAdmins: Array<{ userId: string; displayName: string; avatarUrl: string; role: string }>;
}> {
  const { db, transferId, transferMeta, chatMeta, nowMs } = params;
  const tr = transferMeta.data;
  const expiresAtMs = Number(tr.expiresAtMs || 0);
  if (tr.status !== 'pending' || expiresAtMs > nowMs) {
    return { expired: false, transfer: tr, remainingAdmins: [] };
  }

  const prevDeclined = Array.isArray(tr.declinedAdminIds) ? tr.declinedAdminIds.map(String) : [];
  const nextDeclined = prevDeclined.includes(String(tr.targetAdminUid))
    ? prevDeclined
    : [...prevDeclined, String(tr.targetAdminUid)].slice(0, 50);

  await db.setDoc(
    `ownership_transfers/${transferId}`,
    {
      status: 'expired',
      declinedAdminIds: nextDeclined,
      resolvedAtMs: nowMs,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    },
    ['status', 'declinedAdminIds', 'resolvedAtMs', 'updatedAt'],
    transferMeta.updateTime ? { updateTime: transferMeta.updateTime } : undefined
  );

  if (chatMeta && String(chatMeta.data.activeTransferId || '') === transferId) {
    await db
      .setDoc(
        `chats/${String(tr.chatId)}`,
        {
          activeTransferId: '',
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['activeTransferId', 'updatedAt'],
        chatMeta.updateTime ? { updateTime: chatMeta.updateTime } : undefined
      )
      .catch(() => {});
  }

  const excluded = new Set<string>(nextDeclined);
  const remainingAdmins = await listEligibleAdminMembers(
    db,
    String(tr.chatId),
    String(tr.fromOwnerId),
    excluded
  );
  const typeLabel = tr.chatType === 'channel' ? 'канала' : 'группы';
  const nextHint =
    remainingAdmins.length > 0
      ? `Предложите передачу следующему администратору (доступно: ${remainingAdmins.length}).`
      : 'Подходящих администраторов больше нет — вы остаётесь владельцем и можете повторить передачу позже.';

  await ensureAndSendChannelsBotMessage({
    db,
    recipientUid: String(tr.fromOwnerId),
    content: `Срок подтверждения передачи прав владельца ${typeLabel} „${String(tr.chatName || '')}“ пользователю ${String(tr.targetAdminName || 'Администратор')} истёк.\n${nextHint}`,
    lastPreviewText: `Срок передачи прав для „${String(tr.chatName || '')}“ истёк`,
    msgPrefix: 'msg_tr_exp',
    transferId,
    transferChatId: String(tr.chatId),
    transferChatName: String(tr.chatName || ''),
    transferChatType: tr.chatType === 'channel' ? 'channel' : 'group',
    transferFromOwnerId: String(tr.fromOwnerId),
    transferTargetAdminUid: String(tr.targetAdminUid),
    transferExpiresAtMs: expiresAtMs,
  });

  return {
    expired: true,
    transfer: {
      ...tr,
      status: 'expired',
      declinedAdminIds: nextDeclined,
      resolvedAtMs: nowMs,
    },
    remainingAdmins,
  };
}

async function issueApprovedQrSessionResponse(params: {
  ctx: QrBackendContext;
  sessionId: string;
  doc: Record<string, any>;
  updateTime?: string;
  nowMs: number;
  mintToken: (sa: ServiceAccountCredentials, uid: string, claims?: Record<string, unknown>) => Promise<string>;
}): Promise<Response> {
  const { ctx, sessionId, doc, updateTime, nowMs, mintToken } = params;
  const approvedUid = String(doc.approvedUid || '').trim();
  if (!approvedUid) {
    return jsonResponse({ error: 'Некорректный идентификатор подтверждённого аккаунта' }, 500);
  }

  if (ctx.mode === 'admin') {
    await ctx.db.setDoc(
      `qr_link_sessions/${sessionId}`,
      {
        status: 'consumed',
        consumedAtMs: nowMs,
        desktopSecretHash: '',
        qrNonceHash: '',
        qrCodeHash: '',
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      },
      ['status', 'consumedAtMs', 'desktopSecretHash', 'qrNonceHash', 'qrCodeHash', 'updatedAt'],
      updateTime ? { updateTime } : undefined
    );

    const [pubDoc, privDoc] = await Promise.all([
      ctx.db.getDoc(`users/${approvedUid}`),
      ctx.db.getDoc(`users_private/${approvedUid}`),
    ]);
    if (!pubDoc) {
      return jsonResponse({ error: 'Профиль подтвердившего пользователя не найден' }, 404);
    }

    await ctx.db.setDoc(
      `users/${approvedUid}`,
      { status: 'online', updatedAt: SERVER_TIMESTAMP_SENTINEL },
      ['status', 'updatedAt']
    );

    const customToken = await mintToken(ctx.sa, approvedUid, {
      email_verified: true,
      mender_auth: 'qr_link',
    });

    return jsonResponse({
      status: 'approved',
      authMode: 'firebase_custom_token',
      customToken,
      uid: approvedUid,
      email: privDoc?.email || '',
      displayName: pubDoc.displayName,
      photoURL: pubDoc.avatarUrl,
      requires2FaPin: Boolean(privDoc?.pinHash && privDoc?.twoFactorEnabled !== false),
    });
  }

  const relayRec = ctx.store.get(sessionId);
  const snapshot = relayRec?.sessionProfile
    ? { ...relayRec.sessionProfile, uid: approvedUid }
    : sanitizeRelayProfile({}, approvedUid);
  if (relayRec) {
    relayRec.status = 'consumed';
    relayRec.consumedAtMs = nowMs;
    relayRec.desktopSecretHash = '';
    relayRec.qrNonceHash = '';
    relayRec.qrCodeHash = '';
    relayRec.sessionProfile = undefined;
  }

  const relaySyncToken = await signRelaySyncToken(
    {
      v: 1,
      t: 'mender_relay_sync',
      uid: approvedUid,
      sid: sessionId,
      exp: nowMs + 30 * 24 * 60 * 60 * 1000,
    },
    ctx.hmacSecret
  );

  return jsonResponse({
    status: 'approved',
    authMode: 'session_relay',
    relaySyncToken,
    uid: approvedUid,
    email: snapshot.email,
    displayName: snapshot.displayName,
    photoURL: snapshot.avatarUrl,
    requires2FaPin: Boolean(snapshot.pinHash && snapshot.twoFactorEnabled !== false),
    sessionProfile: snapshot,
  });
}

function sanitizeQrDeviceName(raw: unknown): string {
  const cleaned = String(raw || '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || 'Mender Desktop';
}

function extractQrTokenFromInput(rawInput: unknown): string | null {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 1024) return null;

  if (trimmed.toLowerCase().startsWith('mender://') || trimmed.toLowerCase().startsWith('http://') || trimmed.toLowerCase().startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      const tokenParam = parsed.searchParams.get('token');
      if (tokenParam && tokenParam.length <= 1024) {
        return tokenParam.trim();
      }
      return null;
    } catch {
      return null;
    }
  }

  return trimmed;
}

async function readDocWithMeta(
  db: FirestoreRestClient,
  docPath: string
): Promise<{ data: Record<string, any>; updateTime?: string } | null> {
  if (typeof (db as any).getDocWithMeta === 'function') {
    return (db as any).getDocWithMeta(docPath);
  }
  const data = await db.getDoc(docPath);
  return data ? { data, updateTime: undefined } : null;
}

async function bytesHmacSha1Base64(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  let binary = '';
  const bytes = new Uint8Array(sig);
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

const DEFAULT_STUN_SERVERS: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export async function handleApiRequest(
  request: Request,
  env: ServerEnv,
  deps?: ApiRouterDeps
): Promise<Response> {
  const corsHeaders = buildCorsHeaders(request, env);
  const res = await handleApiRequestInner(request, env, corsHeaders, deps);
  const outHeaders = new Headers(res.headers);
  for (const [key, val] of Object.entries(corsHeaders)) {
    outHeaders.set(key, val);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers: outHeaders,
  });
}

async function handleApiRequestInner(
  request: Request,
  env: ServerEnv,
  corsHeaders: Record<string, string>,
  deps?: ApiRouterDeps
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const fetchImpl = deps?.fetchFn || fetch;
  const clientIp = getClientIp(request);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }

  if (pathname === '/api/relay/status' && request.method === 'GET') {
    return jsonResponse({
      ok: true,
      mode: 'mender_relay',
      ts: Date.now(),
    });
  }

  if (pathname === '/api/health' && request.method === 'GET') {
    let customAuthConfigured = false;
    let authConfigIssue: string | undefined;
    let saTargets = getFirebaseProjectTargets(env);
    try {
      const sa = resolveServiceAccount(env);
      saTargets = getFirebaseProjectTargets(env, sa);
      customAuthConfigured = true;
    } catch (err: any) {
      customAuthConfigured = false;
      authConfigIssue = err?.message || 'FIREBASE_SERVICE_ACCOUNT_JSON not configured';
    }
    const turnConfigured = Boolean(
      (env.CF_TURN_TOKEN_ID && env.CF_TURN_API_TOKEN) ||
        (env.TURN_URLS && (env.TURN_SECRET || (env.TURN_USERNAME && env.TURN_CREDENTIAL)))
    );
    return jsonResponse({
      ok: true,
      service: 'mender-api',
      version: '7.8.0',
      serverTimeMs: Date.now(),
      firebaseProjectId: saTargets.projectId,
      firestoreDatabaseId: saTargets.databaseId,
      customAuthConfigured,
      qrRelayAvailable: true,
      ...(authConfigIssue ? { authConfigIssue } : {}),
      turnConfigured,
    });
  }

  if (pathname === '/api/desktop-installer/meta' && request.method === 'GET') {
    const releasesUrl = 'https://github.com/maksimsusaev249-cmyk/Mender/releases/latest';
    const actionsUrl = 'https://github.com/maksimsusaev249-cmyk/Mender/actions';
    const expectedFilename = 'Mender-Setup-8.0.0-x64.exe';
    const g = globalThis as unknown as {
      __menderGithubReleaseCache?: { checkedAtMs: number; payload: Record<string, any> };
    };
    const nowMs = Date.now();
    if (g.__menderGithubReleaseCache && nowMs - g.__menderGithubReleaseCache.checkedAtMs < 5 * 60 * 1000) {
      return jsonResponse(g.__menderGithubReleaseCache.payload);
    }

    let payload: Record<string, any> = {
      available: false,
      pwaAvailable: true,
      expectedFilename,
      releasesUrl,
      actionsUrl,
    };

    try {
      const ghRes = await Promise.race([
        fetchImpl('https://api.github.com/repos/maksimsusaev249-cmyk/Mender/releases/latest', {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'Mender-App-Installer',
          },
        }),
        new Promise<Response>((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000)),
      ]);
      if (ghRes.ok) {
        const rel = (await ghRes.json().catch(() => null)) as Record<string, any> | null;
        const assets = Array.isArray(rel?.assets) ? rel!.assets : [];
        const exeAsset = assets.find(
          (a: any) =>
            typeof a?.name === 'string' &&
            a.name.toLowerCase().endsWith('.exe') &&
            typeof a?.browser_download_url === 'string'
        );
        if (exeAsset) {
          payload = {
            available: true,
            source: 'github',
            filename: String(exeAsset.name),
            size: Number(exeAsset.size || 0),
            downloadUrl: String(exeAsset.browser_download_url),
            releaseTag: typeof rel?.tag_name === 'string' ? rel.tag_name : undefined,
            releasesUrl,
            actionsUrl,
          };
        }
      }
    } catch {
      // keep structured fallback metadata when GitHub Releases has no published .exe or is unreachable
    }

    g.__menderGithubReleaseCache = { checkedAtMs: nowMs, payload };
    return jsonResponse(payload);
  }

  if (pathname === '/api/sync/state' && request.method === 'GET') {
    const authUser = await authenticateSyncUser(request, env, deps);
    if (!authUser) {
      return jsonResponse({ error: 'Требуется авторизация для синхронизации' }, 401);
    }
    const store = getUserSyncStore();
    let state = store.get(authUser.uid) || createEmptyUserSyncState(authUser.uid);

    if (state.updatedAtMs === 0) {
      try {
        const { db } = await Promise.race([
          getAdminContext(env, deps),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500)),
        ]);
        const remoteDoc = await Promise.race([
          db.getDoc(`users/${authUser.uid}/app_state/sync`),
          new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500)),
        ]);
        if (remoteDoc && typeof remoteDoc === 'object') {
          state = mergeIncomingUserSyncState(state, authUser.uid, remoteDoc);
          store.set(authUser.uid, state);
        }
      } catch {
        // Firestore Admin REST optional when customAuthConfigured is false
      }
    }

    return jsonResponse({
      ok: true,
      uid: authUser.uid,
      authMode: authUser.authMode,
      serverTimeMs: Date.now(),
      state,
    });
  }

  if (pathname === '/api/communities/check-handle' && request.method === 'GET') {
    const rl = checkRateLimit(`comm_check:${clientIp}`, 60, 60_000);
    if (!rl.allowed) {
      return jsonResponse(
        { error: 'Слишком много проверок адреса. Повторите через несколько секунд.', code: 'RATE_LIMIT_EXCEEDED' },
        429,
        { 'Retry-After': String(rl.retryAfterSec) }
      );
    }

    const rawHandle = String(url.searchParams.get('handle') || '').trim();
    const normalizedHandle = normalizeCommunityHandle(rawHandle);
    const validation = validateCommunityHandleAndName('Сообщество', normalizedHandle);
    if (!validation.ok) {
      return jsonResponse({
        available: false,
        normalizedHandle,
        restricted: true,
        reason: validation.error,
        code: 'HANDLE_RESTRICTED',
      });
    }

    try {
      const { db } = await getAdminContext(env, deps);
      const existingHandle = await db.getDoc(`community_handles/${normalizedHandle}`);
      if (existingHandle) {
        return jsonResponse({
          available: false,
          normalizedHandle,
          restricted: false,
          reason: 'Этот @адрес уже занят другим сообществом.',
          code: 'HANDLE_TAKEN',
        });
      }
      return jsonResponse({
        available: true,
        normalizedHandle,
        restricted: false,
      });
    } catch {
      return jsonResponse({
        available: true,
        normalizedHandle,
        restricted: false,
        verificationMode: 'client',
      });
    }
  }

  if (pathname === '/api/turn-credentials' && (request.method === 'GET' || request.method === 'POST')) {
    const rl = checkRateLimit(`turn:${clientIp}`, 40, 60_000);
    if (!rl.allowed) {
      return jsonResponse(
        { error: 'Слишком много запросов TURN-ключей. Подождите немного.', code: 'RATE_LIMIT_EXCEEDED' },
        429,
        { 'Retry-After': String(rl.retryAfterSec) }
      );
    }
    const projectId = env.FIREBASE_PROJECT_ID || getFirebaseProjectTargets(env).projectId;
    const authHeader = request.headers.get('Authorization') || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

    if (!bearerToken) {
      return jsonResponse({ error: 'Требуется авторизация для получения TURN-ключей' }, 401);
    }

    const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
    const verifiedUser = await verifier(bearerToken, projectId);
    if (!verifiedUser) {
      return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
    }

    // 1. Cloudflare Calls Realtime TURN API (optimal for Kazakhstan without VPN)
    if (env.CF_TURN_TOKEN_ID && env.CF_TURN_API_TOKEN) {
      try {
        const cfRes = await fetchImpl(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.CF_TURN_TOKEN_ID)}/credentials/generate-ice-servers`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.CF_TURN_API_TOKEN}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ttl: 86400 }),
          }
        );
        if (cfRes.ok) {
          const cfJson = (await cfRes.json()) as {
            iceServers?: Array<{ urls: string | string[]; username?: string; credential?: string }>;
          };
          if (Array.isArray(cfJson.iceServers) && cfJson.iceServers.length > 0) {
            return jsonResponse({
              iceServers: [...DEFAULT_STUN_SERVERS, ...cfJson.iceServers],
              provider: 'cloudflare-turn',
              ttl: 86400,
            });
          }
        }
      } catch {
        // fallback below
      }
    }

    // 2. Coturn REST API ephemeral HMAC-SHA1 credentials
    if (env.TURN_URLS && env.TURN_SECRET) {
      const urls = env.TURN_URLS.split(',').map(s => s.trim()).filter(Boolean);
      const ttl = 86400;
      const expiry = Math.floor(Date.now() / 1000) + ttl;
      const username = `${expiry}:${verifiedUser.uid}`;
      const credential = await bytesHmacSha1Base64(env.TURN_SECRET, username);
      return jsonResponse({
        iceServers: [
          ...DEFAULT_STUN_SERVERS,
          { urls, username, credential },
        ],
        provider: 'coturn-hmac',
        ttl,
      });
    }

    // 3. Static configured TURN credentials from environment
    if (env.TURN_URLS && env.TURN_USERNAME && env.TURN_CREDENTIAL) {
      const urls = env.TURN_URLS.split(',').map(s => s.trim()).filter(Boolean);
      return jsonResponse({
        iceServers: [
          ...DEFAULT_STUN_SERVERS,
          { urls, username: env.TURN_USERNAME, credential: env.TURN_CREDENTIAL },
        ],
        provider: 'turn-env',
        ttl: 3600,
      });
    }

    // Fallback to STUN servers if TURN env vars are not yet provisioned
    return jsonResponse({
      iceServers: DEFAULT_STUN_SERVERS,
      provider: 'stun-fallback',
      ttl: 3600,
    });
  }

  // -------------------------------------------------------------------------
  // GET /api/auth/recovery/pending (Authenticated trusted device polls requests)
  // -------------------------------------------------------------------------
  if (pathname === '/api/auth/recovery/pending' && request.method === 'GET') {
    const ctx = await resolveRecoveryBackendContext(env, deps);
    const authHeader = request.headers.get('Authorization') || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearerToken) {
      return jsonResponse({ error: 'Требуется авторизация на доверенном устройстве' }, 401);
    }
    const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
    const verified = await verifier(bearerToken, ctx.projectId);
    if (!verified?.uid) {
      return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
    }

    const sessionIdParam = String(url.searchParams.get('sessionId') || '').trim();
    const nowMs = Date.now();
    const pendingList: Array<{
      challengeId: string;
      uid: string;
      requesterDevice: string;
      createdAtMs: number;
      expiresAtMs: number;
      status: string;
    }> = [];

    if (ctx.mode === 'admin') {
      const docs = await listSubcollectionDocsSafe(ctx.db, `users/${verified.uid}`, 'recoveryRequests', 25).catch(
        () => []
      );
      for (const item of docs) {
        const d = item.data;
        const exp = Number(d.expiresAtMs || 0);
        if (d.status !== 'pending' || exp <= nowMs) continue;
        const eligible = Array.isArray(d.eligibleSessionIds) ? (d.eligibleSessionIds as string[]) : [];
        if (sessionIdParam && eligible.length > 0 && !eligible.includes(sessionIdParam)) continue;
        pendingList.push({
          challengeId: String(d.requestId || item.id),
          uid: verified.uid,
          requesterDevice: String(d.requesterDevice || 'Новое устройство'),
          createdAtMs: Number(d.createdAtMs || nowMs),
          expiresAtMs: exp,
          status: String(d.status),
        });
      }
    } else {
      for (const ch of ctx.challenges.values()) {
        if (ch.uid !== verified.uid || ch.status !== 'pending' || ch.expiresAtMs <= nowMs) continue;
        if (sessionIdParam && ch.eligibleSessionIds.length > 0 && !ch.eligibleSessionIds.includes(sessionIdParam)) {
          continue;
        }
        pendingList.push({
          challengeId: ch.challengeId,
          uid: ch.uid,
          requesterDevice: ch.requesterDevice,
          createdAtMs: ch.createdAtMs,
          expiresAtMs: ch.expiresAtMs,
          status: ch.status,
        });
      }
    }

    pendingList.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return jsonResponse({ requests: pendingList });
  }

  // -------------------------------------------------------------------------
  // GET /api/chats/ownership-transfer/status (Owner/member checks transfer status & admins)
  // -------------------------------------------------------------------------
  if (pathname === '/api/chats/ownership-transfer/status' && request.method === 'GET') {
    const { db, projectId } = await getAdminContext(env, deps);
    const authHeader = request.headers.get('Authorization') || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearerToken) {
      return jsonResponse({ error: 'Требуется авторизация' }, 401);
    }
    const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
    const verified = await verifier(bearerToken, projectId);
    if (!verified?.uid) {
      return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
    }

    const chatId = String(url.searchParams.get('chatId') || '').trim();
    if (!chatId || !/^[a-zA-Z0-9_-]{1,128}$/.test(chatId)) {
      return jsonResponse({ error: 'Некорректный идентификатор чата' }, 400);
    }

    const chatMeta = await readDocWithMeta(db, `chats/${chatId}`);
    if (!chatMeta) {
      return jsonResponse({ error: 'Чат не найден' }, 404);
    }
    const chat = chatMeta.data;
    const memberDoc = await db.getDoc(`chats/${chatId}/members/${verified.uid}`);
    if (chat.ownerId !== verified.uid && !memberDoc) {
      return jsonResponse({ error: 'Нет доступа к информации об этом чате' }, 403);
    }

    const nowMs = Date.now();
    const rawTransfers = await db.runStructuredQuery('ownership_transfers', 'chatId', 'EQUAL', chatId, 50);
    const transfers: Record<string, any>[] = [];
    for (const tr of rawTransfers) {
      if (tr.status === 'pending' && Number(tr.expiresAtMs || 0) <= nowMs) {
        const meta = await readDocWithMeta(db, `ownership_transfers/${String(tr.transferId)}`);
        if (meta && meta.data.status === 'pending') {
          const res = await expireTransferIfOverdue({
            db,
            transferId: String(tr.transferId),
            transferMeta: meta,
            chatMeta,
            nowMs,
          }).catch(() => null);
          if (res?.expired) {
            transfers.push(res.transfer);
            continue;
          }
        }
      }
      transfers.push(tr);
    }

    const activeId = String(chat.activeTransferId || '');
    const activeTransfer = activeId
      ? transfers.find(t => t.transferId === activeId) || (await db.getDoc(`ownership_transfers/${activeId}`))
      : null;

    const declinedSet = new Set<string>();
    for (const t of transfers) {
      if (Array.isArray(t.declinedAdminIds)) {
        t.declinedAdminIds.forEach((id: unknown) => {
          if (typeof id === 'string' && id) declinedSet.add(id);
        });
      }
      if ((t.status === 'declined' || t.status === 'expired') && t.targetAdminUid) {
        declinedSet.add(String(t.targetAdminUid));
      }
    }

    const allAdmins = await listEligibleAdminMembers(db, chatId, String(chat.ownerId));
    const eligibleAdmins = allAdmins.filter(a => !declinedSet.has(a.userId));

    return jsonResponse({
      ok: true,
      chatId,
      ownerId: chat.ownerId,
      activeTransfer: activeTransfer && activeTransfer.status === 'pending' ? activeTransfer : null,
      allAdmins,
      eligibleAdmins,
      declinedAdminIds: Array.from(declinedSet),
    });
  }

  // -------------------------------------------------------------------------
  // GET /api/chats/invite?code=... (Resolve invite code or chat preview)
  // -------------------------------------------------------------------------
  if (pathname === '/api/chats/invite' && request.method === 'GET') {
    const { db, projectId } = await getAdminContext(env, deps);
    const authHeader = request.headers.get('Authorization') || '';
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!bearerToken) {
      return jsonResponse({ error: 'Требуется авторизация' }, 401);
    }
    const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
    const verified = await verifier(bearerToken, projectId);
    if (!verified?.uid) {
      return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
    }

    const rawCode = String(url.searchParams.get('code') || '').trim();
    if (!rawCode || !/^[a-zA-Z0-9_-]{4,128}$/.test(rawCode)) {
      return jsonResponse({ error: 'Некорректная ссылка-приглашение' }, 400);
    }

    if (rawCode.startsWith('u_') && rawCode.length > 4) {
      const targetUid = rawCode.slice(2).trim();
      if (!/^[a-zA-Z0-9_-]{3,128}$/.test(targetUid)) {
        return jsonResponse({ error: 'Некорректный QR-код пользователя' }, 400);
      }
      const targetUser = await db.getDoc(`users/${targetUid}`);
      if (!targetUser) {
        return jsonResponse({ error: 'Пользователь по этому QR-коду не найден' }, 404);
      }
      const sortedPair = [verified.uid, targetUid].sort();
      const dmChatId = `dm_${sortedPair[0].slice(0, 20)}_${sortedPair[1].slice(0, 20)}`;
      const existingDm = await db.getDoc(`chats/${dmChatId}`).catch(() => null);
      const displayName = String(targetUser.displayName || targetUser.username || 'Пользователь');
      const username = String(targetUser.username || 'user');
      return jsonResponse({
        ok: true,
        invite: {
          inviteCode: rawCode,
          chatId: dmChatId,
          chatType: 'direct',
          name: displayName,
          targetUsername: username,
          description: String(targetUser.bio || `@${username}`),
          avatarUrl: String(targetUser.avatarUrl || ''),
          visibility: 'private',
          joinByRequest: false,
          membersCount: 2,
          ownerId: targetUid,
          isActive: true,
        },
        isMember: Boolean(existingDm),
        myRole: existingDm ? 'member' : null,
        existingRequest: null,
      });
    }

    let invite = await db.getDoc(`chat_invites/${rawCode}`);
    let chat: Record<string, any> | null = null;
    if (invite && invite.chatId) {
      chat = await db.getDoc(`chats/${String(invite.chatId)}`);
    } else {
      const possibleChat = await db.getDoc(`chats/${rawCode}`);
      if (possibleChat && (possibleChat.type === 'group' || possibleChat.type === 'channel')) {
        if (possibleChat.visibility === 'public') {
          chat = possibleChat;
        } else {
          const callerMember = await db.getDoc(`chats/${rawCode}/members/${verified.uid}`);
          if (possibleChat.ownerId === verified.uid || Boolean(callerMember)) {
            chat = possibleChat;
            if (possibleChat.inviteCode) {
              invite = await db.getDoc(`chat_invites/${String(possibleChat.inviteCode)}`);
            }
          }
        }
      }
    }

    if (!chat) {
      return jsonResponse({ error: 'Ссылка-приглашение недействительна или устарела' }, 404);
    }
    if (invite && invite.isActive === false) {
      return jsonResponse({ error: 'Эта ссылка-приглашение была отозвана администратором' }, 410);
    }
    if (invite && chat.inviteCode && String(chat.inviteCode) !== String(invite.inviteCode)) {
      return jsonResponse({ error: 'Эта ссылка-приглашение устарела' }, 410);
    }

    const chatId = String(chat.chatId);
    const memberDoc = await db.getDoc(`chats/${chatId}/members/${verified.uid}`);
    const reqDoc = await db.getDoc(`chat_join_requests/${chatId}_${verified.uid}`);
    const effectiveJoinByRequest =
      typeof chat.joinByRequest === 'boolean'
        ? chat.joinByRequest
        : chat.visibility === 'private';

    let resolvedInviteCode = String(invite?.inviteCode || chat.inviteCode || '');
    const isAdmin =
      chat.ownerId === verified.uid ||
      memberDoc?.role === 'owner' ||
      memberDoc?.role === 'admin';

    if ((!invite || !resolvedInviteCode) && isAdmin) {
      resolvedInviteCode =
        resolvedInviteCode ||
        `inv_${Date.now().toString(36)}_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      const admins = await listEligibleAdminMembers(db, chatId, String(chat.ownerId));
      const adminIds = Array.from(new Set([String(chat.ownerId), ...admins.map(a => a.userId)])).slice(0, 50);
      const autoInviteDoc: Record<string, unknown> = {
        inviteCode: resolvedInviteCode,
        chatId,
        chatType: chat.type === 'channel' ? 'channel' : 'group',
        name: String(chat.name || 'Чат').slice(0, 100),
        description: String(chat.description || '').slice(0, 500),
        avatarUrl: String(chat.avatarUrl || '').slice(0, 2000),
        visibility: chat.visibility === 'private' ? 'private' : 'public',
        joinByRequest: effectiveJoinByRequest,
        membersCount: Number(chat.membersCount || 1),
        ownerId: String(chat.ownerId),
        adminIds,
        createdBy: verified.uid,
        isActive: true,
        createdAt: SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };
      await db.setDoc(`chat_invites/${resolvedInviteCode}`, autoInviteDoc).catch(() => {});
      await db
        .setDoc(
          `chats/${chatId}`,
          {
            inviteCode: resolvedInviteCode,
            joinByRequest: effectiveJoinByRequest,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['inviteCode', 'joinByRequest', 'updatedAt']
        )
        .catch(() => {});
    }

    return jsonResponse({
      ok: true,
      invite: {
        inviteCode: resolvedInviteCode || chatId,
        chatId,
        chatType: chat.type === 'channel' ? 'channel' : 'group',
        name: String(chat.name || 'Чат'),
        description: String(chat.description || ''),
        avatarUrl: String(chat.avatarUrl || ''),
        visibility: chat.visibility === 'private' ? 'private' : 'public',
        joinByRequest: effectiveJoinByRequest,
        membersCount: Number(chat.membersCount || 1),
        ownerId: String(chat.ownerId || ''),
        isActive: true,
      },
      isMember: Boolean(memberDoc) || chat.ownerId === verified.uid,
      myRole: memberDoc?.role || (chat.ownerId === verified.uid ? 'owner' : null),
      existingRequest: reqDoc || null,
    });
  }

  // -------------------------------------------------------------------------
  // GET /api/chats/join-requests/list?chatId=...
  // -------------------------------------------------------------------------
  if (pathname === '/api/chats/join-requests/list' && request.method === 'GET') {
    const authUser = await authenticateSyncUser(request, env, deps);
    if (!authUser?.uid) {
      return jsonResponse({ error: 'Требуется авторизация' }, 401);
    }

    const chatId = String(url.searchParams.get('chatId') || '').trim();
    if (!chatId || !/^[a-zA-Z0-9_-]{1,128}$/.test(chatId)) {
      return jsonResponse({ error: 'Некорректный идентификатор чата' }, 400);
    }

    const globalObj = globalThis as unknown as {
      __menderRelayDocs?: Map<string, { data: Record<string, any>; updatedAtMs: number }>;
    };
    const relayDocs = globalObj.__menderRelayDocs;

    try {
      const { db } = await getAdminContext(env, deps);
      const chat = await db.getDoc(`chats/${chatId}`);
      if (chat) {
        const memberDoc = await db.getDoc(`chats/${chatId}/members/${authUser.uid}`);
        const isStaff =
          chat.ownerId === authUser.uid ||
          memberDoc?.role === 'owner' ||
          memberDoc?.role === 'admin' ||
          memberDoc?.role === 'moderator';
        if (!isStaff) {
          return jsonResponse({ error: 'Только владелец, администратор или модератор могут просматривать заявки' }, 403);
        }
        const requests = await db.runStructuredQuery('chat_join_requests', 'chatId', 'EQUAL', chatId, 100);
        const pendingFromDb = requests.filter(r => r.status === 'pending');
        if (relayDocs && relayDocs.size > 0) {
          const merged = new Map<string, Record<string, any>>();
          pendingFromDb.forEach(r => merged.set(String(r.requestId), r));
          relayDocs.forEach((entry, p) => {
            if (p.startsWith('chat_join_requests/') && entry.data?.chatId === chatId) {
              if (entry.data.status === 'pending') {
                merged.set(String(entry.data.requestId), entry.data);
              } else {
                merged.delete(String(entry.data.requestId));
              }
            }
          });
          return jsonResponse({ ok: true, requests: Array.from(merged.values()) });
        }
        return jsonResponse({
          ok: true,
          requests: pendingFromDb,
        });
      }
    } catch {
      // Fallback to relay store below
    }

    const relayRequests: Record<string, any>[] = [];
    if (relayDocs) {
      relayDocs.forEach((entry, p) => {
        if (
          p.startsWith('chat_join_requests/') &&
          entry.data?.chatId === chatId &&
          entry.data?.status === 'pending' &&
          (entry.data?.chatOwnerId === authUser.uid ||
            (Array.isArray(entry.data?.adminIds) && entry.data.adminIds.includes(authUser.uid)))
        ) {
          relayRequests.push(entry.data);
        }
      });
    }
    return jsonResponse({ ok: true, requests: relayRequests });
  }

  if (pathname.startsWith('/api/mender-plus/')) {
    const authUser = await authenticateSyncUser(request, env, deps).catch(() => null);
    let db: FirestoreRestClient | null = null;
    try {
      ({ db } = await getAdminContext(env, deps));
    } catch {
      db = null;
    }
    const mpResponse = await handleMenderPlusRoute({
      request,
      pathname,
      url,
      env,
      authUser,
      db,
      fetchImpl,
    });
    if (mpResponse) return mpResponse;
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Маршрут не найден' }, 404);
  }

  let body: Record<string, any> = {};
  try {
    body = (await request.json()) as Record<string, any>;
  } catch {
    return jsonResponse({ error: 'Некорректное JSON-тело запроса' }, 400);
  }

  const mintToken = deps?.mintCustomToken || createFirebaseCustomToken;

  try {
    // -----------------------------------------------------------------------
    // POST /api/communities/create
    // -----------------------------------------------------------------------
    if (pathname === '/api/communities/create') {
      const projectId = env.FIREBASE_PROJECT_ID || getFirebaseProjectTargets(env).projectId;
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация для создания сообщества' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verifiedUser = await verifier(bearerToken, projectId);
      if (!verifiedUser?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const rl = checkRateLimit(`comm_create:${verifiedUser.uid}:${clientIp}`, 10, 60_000);
      if (!rl.allowed) {
        return jsonResponse(
          { error: 'Слишком частые попытки создания сообществ. Повторите позже.', code: 'RATE_LIMIT_EXCEEDED' },
          429,
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }

      const rawName = String(body.name || '').trim();
      const rawHandle = String(body.handle || '').trim();
      const validation = validateCommunityHandleAndName(rawName, rawHandle);
      if (!validation.ok) {
        return jsonResponse(
          { error: validation.error || 'Некорректные данные сообщества', code: 'COMMUNITY_VALIDATION_FAILED' },
          400
        );
      }

      const categoryId = String(body.categoryId || 'cat_other').trim();
      const category = COMMUNITY_CATEGORIES.find((c) => c.id === categoryId);
      if (!category) {
        return jsonResponse({ error: 'Указана недопустимая категория сообщества', code: 'INVALID_CATEGORY' }, 400);
      }

      const visibility = body.visibility === 'private' ? 'private' : 'public';
      const postingPolicy =
        body.postingPolicy === 'owner_admins' || body.postingPolicy === 'members' || body.postingPolicy === 'all'
          ? body.postingPolicy
          : 'owner_admins';
      const invitePolicy = body.invitePolicy === 'members' ? 'members' : 'owner_admins';
      const clientMessagingPolicy =
        body.clientMessagingPolicy === 'subscribers' || body.clientMessagingPolicy === 'nobody'
          ? body.clientMessagingPolicy
          : 'all';
      const description = String(body.description || '').trim().slice(0, 600);
      const rulesText = String(body.rulesText || '').trim().slice(0, 4000);
      const avatarUrl = String(body.avatarUrl || '').trim().slice(0, 2000);
      const coverUrl = String(body.coverUrl || '').trim().slice(0, 2000);
      const preModerationEnabled = Boolean(body.preModerationEnabled);
      const commentsEnabled = body.commentsEnabled !== false;
      const reactionsEnabled = body.reactionsEnabled !== false;

      const safeIdSuffix = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
      const communityId = `comm_${Date.now()}_${safeIdSuffix}`;

      try {
        const { db } = await getAdminContext(env, deps);
        const existingHandle = await db.getDoc(`community_handles/${validation.normalizedHandle}`);
        if (existingHandle) {
          return jsonResponse(
            { error: 'Этот @адрес уже занят другим сообществом.', code: 'HANDLE_TAKEN' },
            409
          );
        }

        const userPub = await db.getDoc(`users/${verifiedUser.uid}`);
        const ownerName = String(userPub?.displayName || body.ownerName || 'Пользователь Mender').slice(0, 80);
        const ownerUsername = String(userPub?.username || body.ownerUsername || 'user').slice(0, 40);
        const ownerAvatar = String(userPub?.avatarUrl || body.ownerAvatar || '').slice(0, 2000);

        try {
          await db.setDoc(
            `community_handles/${validation.normalizedHandle}`,
            {
              handle: validation.normalizedHandle,
              communityId,
              ownerId: verifiedUser.uid,
              createdAt: SERVER_TIMESTAMP_SENTINEL,
            },
            undefined,
            { exists: false }
          );
        } catch (handleErr: any) {
          if (String(handleErr?.message || '').includes('FIRESTORE_PRECONDITION_FAILED')) {
            return jsonResponse(
              { error: 'Этот @адрес только что был занят.', code: 'HANDLE_TAKEN' },
              409
            );
          }
          throw handleErr;
        }

        const communityDoc = {
          communityId,
          name: validation.cleanName,
          handle: validation.normalizedHandle,
          description,
          avatarUrl,
          coverUrl,
          categoryId: category.id,
          categoryName: category.name,
          visibility,
          postingPolicy,
          invitePolicy,
          clientMessagingPolicy,
          preModerationEnabled,
          commentsEnabled,
          reactionsEnabled,
          rulesText,
          ownerId: verifiedUser.uid,
          ownerName,
          ownerUsername,
          membersCount: 1,
          postsCount: 0,
          isVerified: false,
          status: 'active',
          createdAt: SERVER_TIMESTAMP_SENTINEL,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        };

        await db.setDoc(`communities/${communityId}`, communityDoc);
        await db.setDoc(`communities/${communityId}/members/${verifiedUser.uid}`, {
          communityId,
          userId: verifiedUser.uid,
          displayName: ownerName,
          username: ownerUsername,
          avatarUrl: ownerAvatar,
          role: 'owner',
          joinedAt: SERVER_TIMESTAMP_SENTINEL,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        });
        await db.setDoc(`communities/${communityId}/audit_logs/log_init_${safeIdSuffix}`, {
          logId: `log_init_${safeIdSuffix}`,
          communityId,
          actorId: verifiedUser.uid,
          actorName: ownerName,
          action: 'community_created',
          targetId: communityId,
          details: `Создано сообщество @${validation.normalizedHandle}`,
          createdAt: SERVER_TIMESTAMP_SENTINEL,
        });

        return jsonResponse({ ok: true, mode: 'server', community: communityDoc }, 201);
      } catch (adminErr: any) {
        const msg = String(adminErr?.message || '');
        if (!msg.includes('SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED')) {
          throw adminErr;
        }
        return jsonResponse({
          ok: true,
          mode: 'client_commit',
          communityPayload: {
            communityId,
            name: validation.cleanName,
            handle: validation.normalizedHandle,
            description,
            avatarUrl,
            coverUrl,
            categoryId: category.id,
            categoryName: category.name,
            visibility,
            postingPolicy,
            invitePolicy,
            preModerationEnabled,
            commentsEnabled,
            reactionsEnabled,
            rulesText,
            ownerId: verifiedUser.uid,
            membersCount: 1,
            postsCount: 0,
            isVerified: false,
            status: 'active',
          },
        });
      }
    }

    // -----------------------------------------------------------------------
    // POST /api/communities/report
    // -----------------------------------------------------------------------
    if (pathname === '/api/communities/report') {
      const projectId = env.FIREBASE_PROJECT_ID || getFirebaseProjectTargets(env).projectId;
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация для отправки жалобы' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verifiedUser = await verifier(bearerToken, projectId);
      if (!verifiedUser?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const rl = checkRateLimit(`comm_report:${verifiedUser.uid}:${clientIp}`, 15, 60_000);
      if (!rl.allowed) {
        return jsonResponse(
          { error: 'Слишком много жалоб подряд. Повторите позже.', code: 'RATE_LIMIT_EXCEEDED' },
          429,
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }

      const targetId = String(body.targetId || '').trim();
      const targetType = body.targetType === 'community_post' ? 'community_post' : body.targetType === 'community' ? 'community' : '';
      const reason = String(body.reason || '').trim().slice(0, 1000);
      if (!targetId || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetId) || !targetType || reason.length < 3) {
        return jsonResponse({ error: 'Укажите корректный объект и причину жалобы (от 3 символов)' }, 400);
      }

      const reportId = `rep_${Date.now()}_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
      try {
        const { db } = await getAdminContext(env, deps);
        await db.setDoc(`reports/${reportId}`, {
          reportId,
          reporterId: verifiedUser.uid,
          targetId,
          targetType,
          reason,
          status: 'open',
          createdAt: SERVER_TIMESTAMP_SENTINEL,
        });
        return jsonResponse({ ok: true, mode: 'server', reportId }, 201);
      } catch (err: any) {
        if (String(err?.message || '').includes('SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED')) {
          return jsonResponse({ ok: true, mode: 'client_commit', reportId });
        }
        throw err;
      }
    }

    // -----------------------------------------------------------------------
    // POST /api/communities/verify (Fail-closed platform admin endpoint)
    // -----------------------------------------------------------------------
    if (pathname === '/api/communities/verify') {
      const rl = checkRateLimit(`comm_verify:${clientIp}`, 15, 60_000);
      if (!rl.allowed) {
        return jsonResponse(
          { error: 'Превышен лимит запросов верификации', code: 'RATE_LIMIT_EXCEEDED' },
          429,
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }

      const projectId = env.FIREBASE_PROJECT_ID || getFirebaseProjectTargets(env).projectId;
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const adminSecretHeader = String(request.headers.get('X-Mender-Admin-Secret') || '').trim();

      let callerUid: string | null = null;
      if (bearerToken) {
        const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
        const verifiedUser = await verifier(bearerToken, projectId);
        callerUid = verifiedUser?.uid || null;
      }

      const configuredSecret = String(env.MENDER_ADMIN_SECRET || '').trim();
      const configuredAdminUids = String(env.MENDER_ADMIN_UIDS || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const secretMatched = Boolean(configuredSecret && adminSecretHeader && constantTimeEqual(adminSecretHeader, configuredSecret));
      const uidMatched = Boolean(callerUid && configuredAdminUids.includes(callerUid));

      if (!secretMatched && !uidMatched) {
        return jsonResponse(
          { error: 'Доступ запрещён: официальный статус сообщества может выдавать только администрация Mender.' },
          403
        );
      }

      const communityId = String(body.communityId || '').trim();
      if (!communityId || !/^[a-zA-Z0-9_-]{1,128}$/.test(communityId)) {
        return jsonResponse({ error: 'Некорректный ID сообщества' }, 400);
      }

      const nextVerified = typeof body.isVerified === 'boolean' ? body.isVerified : undefined;
      const nextStatus = body.status === 'active' || body.status === 'suspended' ? body.status : undefined;
      if (nextVerified === undefined && nextStatus === undefined) {
        return jsonResponse({ error: 'Укажите isVerified или status для обновления' }, 400);
      }

      const { db } = await getAdminContext(env, deps);
      const existingCommunity = await db.getDoc(`communities/${communityId}`);
      if (!existingCommunity) {
        return jsonResponse({ error: 'Сообщество не найдено' }, 404);
      }

      const patch: Record<string, unknown> = {
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };
      const mask: string[] = ['updatedAt'];
      if (nextVerified !== undefined) {
        patch.isVerified = nextVerified;
        mask.push('isVerified');
      }
      if (nextStatus !== undefined) {
        patch.status = nextStatus;
        mask.push('status');
      }

      await db.setDoc(`communities/${communityId}`, patch, mask);
      return jsonResponse({ ok: true, communityId, isVerified: nextVerified ?? existingCommunity.isVerified, status: nextStatus ?? existingCommunity.status });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/login
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/login') {
      const rl = checkRateLimit(`auth_login:${clientIp}`, 30, 60_000);
      if (!rl.allowed) {
        return jsonResponse(
          { error: 'Слишком много попыток входа. Пожалуйста, подождите минуту.', code: 'RATE_LIMIT_EXCEEDED' },
          429,
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }
      const rawIdentifier = String(body.identifier || '').trim();
      const rawPassword = String(body.password || '');

      if (!rawIdentifier) {
        return jsonResponse({ error: 'Введите @юзернейм, имя или почту' }, 400);
      }
      if (!rawPassword || rawPassword.length < 4) {
        return jsonResponse({ error: 'Введите пароль от вашего аккаунта' }, 400);
      }

      const { db, sa } = await getAdminContext(env, deps);
      const { uid, normalizedEmail, pubDoc, privDoc } = await findAccountByIdentifierServer(
        db,
        rawIdentifier
      );

      if (!pubDoc) {
        return jsonResponse(
          {
            error:
              'Аккаунт с таким @юзернеймом, именем или почтой не найден! Нажмите «Регистрация», чтобы создать аккаунт.',
          },
          404
        );
      }

      const lockoutDocPath = `auth_login_lockouts/${uid}`;
      const lockoutDoc = await db.getDoc(lockoutDocPath).catch(() => null);
      const nowMs = Date.now();
      const lockedUntilMs = Number(lockoutDoc?.lockedUntilMs || 0);
      if (lockedUntilMs > nowMs) {
        const retrySec = Math.ceil((lockedUntilMs - nowMs) / 1000);
        return jsonResponse(
          {
            error: `Слишком много неверных попыток входа! Подождите ${retrySec} сек. или воспользуйтесь восстановлением доступа.`,
            code: 'TOO_MANY_LOGIN_ATTEMPTS',
            retryAfterSeconds: retrySec,
          },
          429
        );
      }

      const recordFailedLoginServer = async () => {
        const prevAttempts =
          lockedUntilMs > 0 && lockedUntilMs <= nowMs ? 0 : Number(lockoutDoc?.attempts || 0);
        const nextAttempts = prevAttempts + 1;
        const nextLockUntil = nextAttempts >= 5 ? nowMs + 30_000 : 0;
        await db
          .setDoc(lockoutDocPath, {
            uid,
            attempts: nextAttempts,
            lockedUntilMs: nextLockUntil,
            updatedAtMs: nowMs,
          })
          .catch(() => {});
        if (nextAttempts >= 5) {
          return jsonResponse(
            {
              error: 'Слишком много неверных попыток пароля (5 из 5). Вход временно заблокирован на 30 секунд.',
              code: 'TOO_MANY_LOGIN_ATTEMPTS',
              attemptsLeft: 0,
              retryAfterSeconds: 30,
            },
            429
          );
        }
        return jsonResponse(
          {
            error: 'Неверный пароль от аккаунта!',
            code: 'INVALID_PASSWORD',
            attemptsLeft: Math.max(0, 5 - nextAttempts),
          },
          401
        );
      };

      if (privDoc?.passwordHash && privDoc?.passwordSalt) {
        const valid = await verifyPasswordHashServer(
          rawPassword,
          String(privDoc.passwordSalt),
          String(privDoc.passwordHash)
        );
        if (!valid) {
          return await recordFailedLoginServer();
        }
      } else if (privDoc?.pinHash && privDoc?.pinSalt) {
        const digitsOnly = rawPassword.replace(/\D/g, '');
        const matchesLegacyPin =
          digitsOnly.length >= 4 &&
          (await verifyPinHashServer(digitsOnly, String(privDoc.pinSalt), String(privDoc.pinHash)));
        if (!matchesLegacyPin) {
          return await recordFailedLoginServer();
        }
        const pwdSalt = generateSaltHex(16);
        const pwdHash = await hashPasswordServer(rawPassword, pwdSalt);
        await db.setDoc(
          `users_private/${uid}`,
          {
            passwordHash: pwdHash,
            passwordSalt: pwdSalt,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['passwordHash', 'passwordSalt', 'updatedAt']
        );
      } else {
        return jsonResponse(
          {
            error:
              'Для этого аккаунта ещё не задан пароль входа. Войдите через Google, SMS или QR-код и установите пароль в настройках.',
            code: 'PASSWORD_NOT_SET',
          },
          403
        );
      }

      if (lockoutDoc) {
        await db
          .setDoc(lockoutDocPath, {
            uid,
            attempts: 0,
            lockedUntilMs: 0,
            updatedAtMs: nowMs,
          })
          .catch(() => {});
      }

      await db.setDoc(
        `users/${uid}`,
        { status: 'online', updatedAt: SERVER_TIMESTAMP_SENTINEL },
        ['status', 'updatedAt']
      );

      const customToken = await mintToken(sa, uid, {
        email_verified: true,
        mender_auth: 'password',
      });

      return jsonResponse({
        customToken,
        uid,
        email: privDoc?.email || normalizedEmail,
        displayName: pubDoc.displayName,
        photoURL: pubDoc.avatarUrl,
        requires2FaPin: Boolean(privDoc?.pinHash && privDoc?.twoFactorEnabled !== false),
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/register
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/register') {
      const cyrillicMap: Record<string, string> = {
        а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh',
        з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o',
        п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts',
        ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
      };
      const toLatinSlug = (val: string) =>
        val
          .trim()
          .toLowerCase()
          .replace(/^@/, '')
          .split('')
          .map(ch => cyrillicMap[ch] ?? ch)
          .join('')
          .replace(/[^a-z0-9_]/g, '_')
          .replace(/_+/g, '_')
          .replace(/^_+|_+$/g, '');

      const cleanName = String(body.displayName || '').trim();
      const trimmedEmail = String(body.email || '').trim().toLowerCase();
      const rawUsernameInput = toLatinSlug(String(body.username || ''));
      const password = String(body.password || '');
      const cleanPin = String(body.pin2FA || '').replace(/\D/g, '');
      const rawPhone = String(body.phone || '').trim();
      const cleanPhone = rawPhone ? rawPhone.replace(/[^\d+]/g, '').slice(0, 32) : '';

      if (!cleanName) {
        return jsonResponse({ error: 'Введите ваше имя' }, 400);
      }

      const fallbackPrefix = trimmedEmail
        ? toLatinSlug(trimmedEmail.split('@')[0] || '')
        : toLatinSlug(cleanName) || `user_${Math.floor(1000 + Math.random() * 9000)}`;

      const baseUsername = rawUsernameInput || fallbackPrefix || `user_${Math.floor(1000 + Math.random() * 9000)}`;
      const cleanUsername = (baseUsername.length >= 3 ? baseUsername : `user_${baseUsername}`).slice(0, 40);

      if (!password || password.length < 6) {
        return jsonResponse(
          { error: 'Пароль должен содержать минимум 6 символов (буквы, цифры или спецсимволы)' },
          400
        );
      }

      if (cleanPin) {
        if (cleanPin.length < 4 || cleanPin.length > 8) {
          return jsonResponse(
            { error: '2FA PIN-код должен содержать от 4 до 8 цифр (или оставьте поле пустым)' },
            400
          );
        }
        if (/^(\d)\1+$/.test(cleanPin) || cleanPin === '1234' || cleanPin === '123456') {
          return jsonResponse(
            { error: 'Слабый 2FA PIN-код! Не используйте одинаковые цифры (0000, 1111) или 1234.' },
            400
          );
        }
      }

      const normalizedEmail = trimmedEmail
        ? trimmedEmail.includes('@')
          ? trimmedEmail
          : `${trimmedEmail}@mender.app`
        : `${cleanUsername}@mender.app`;

      const { db, sa } = await getAdminContext(env, deps);
      const uid = await deriveUidFromEmailServer(normalizedEmail);

      const existingPub = await db.getDoc(`users/${uid}`);
      if (existingPub) {
        return jsonResponse(
          { error: 'Такой аккаунт уже зарегистрирован! Нажмите «Войти» и введите свой пароль.' },
          409
        );
      }

      const dupUsernames = await db.runStructuredQuery('users', 'username', 'EQUAL', cleanUsername, 2);
      if (dupUsernames.length > 0) {
        return jsonResponse(
          {
            error: `Юзернейм @${cleanUsername} уже занят. Выберите другой @username или войдите в существующий аккаунт.`,
          },
          409
        );
      }

      if (cleanPhone.length >= 7) {
        const dupPhones = await db.runStructuredQuery('users_private', 'phone', 'EQUAL', cleanPhone, 2);
        if (dupPhones.length > 0) {
          return jsonResponse(
            {
              error: `Номер телефона ${cleanPhone} уже привязан к существующему аккаунту. Войдите в свой аккаунт.`,
            },
            409
          );
        }
      }

      const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(
        cleanName
      )}&background=0077FF&color=fff&bold=true`;

      const passwordSalt = generateSaltHex(16);
      const passwordHash = await hashPasswordServer(password, passwordSalt);
      const pinSalt = cleanPin ? generateSaltHex(16) : '';
      const pinHash = cleanPin ? await hashPinServer(cleanPin, pinSalt) : '';
      const { plaintextCodes: recoveryPlaintextCodes, records: recoveryCodeRecords } =
        await generateUniqueRecoveryCodesServer(5);
      const recoveryCodesUpdatedAtMs = Date.now();

      const trialStartedAtMs = Date.now();
      const trialExpiresAtMs = trialStartedAtMs + MENDER_PLUS_TRIAL_MS;

      const publicDoc = {
        uid,
        displayName: cleanName.slice(0, 80),
        username: cleanUsername,
        avatarUrl: defaultAvatar,
        bio: 'Привет! Я на связи в Mender.',
        status: 'online',
        privacyLastSeen: 'everyone',
        privacyPhoto: 'everyone',
        privacyCalls: 'everyone',
        privacyFriends: 'everyone',
        followersCount: 0,
        followingCount: 0,
        menderPlusStatus: 'trial',
        menderPlusExpiresAtMs: trialExpiresAtMs,
        menderPlusTrialUsed: true,
        menderPlusSource: 'trial',
        menderPlusBadgeStyle: 'gold',
        menderPlusShowBadge: true,
        createdAt: SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };

      const privateDoc = {
        uid,
        email: normalizedEmail.slice(0, 254),
        phone: cleanPhone,
        pinHash,
        pinSalt,
        passwordHash,
        passwordSalt,
        recoveryCodes: recoveryCodeRecords,
        recoveryCodesUpdatedAtMs,
        darkMode: false,
        notificationsEnabled: true,
        soundEnabled: true,
        twoFactorEnabled: Boolean(pinHash),
        menderPlusTrialUsed: true,
        menderPlusTrialStartedAtMs: trialStartedAtMs,
        menderPlusExpiresAtMs: trialExpiresAtMs,
        menderPlusSource: 'trial',
        createdAt: SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };

      await Promise.all([
        db.setDoc(`users/${uid}`, publicDoc),
        db.setDoc(`users_private/${uid}`, privateDoc),
      ]);

      const customToken = await mintToken(sa, uid, {
        email_verified: true,
        mender_auth: 'register',
      });

      return jsonResponse({
        customToken,
        uid,
        email: normalizedEmail,
        displayName: publicDoc.displayName,
        photoURL: publicDoc.avatarUrl,
        requires2FaPin: false,
        recoveryCodes: recoveryPlaintextCodes,
        recoveryCodeHints: recoveryCodeRecords.map(r => r.hint),
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/demo-session
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/demo-session') {
      const nowMs = Date.now();
      const randSuffix = Math.floor(1000 + Math.random() * 9000);
      const randHex = Math.random().toString(36).slice(2, 8);
      const uid = `u_${nowMs.toString(36)}_${randHex}`;
      const demoEmail = `user_${randSuffix}@mender.app`;
      const secret = getFallbackQrRelaySecret(env);

      const relaySyncToken = await signRelaySyncToken(
        {
          v: 1,
          t: 'mender_relay_sync',
          uid,
          sid: `demo_${nowMs}_${randHex}`,
          exp: nowMs + 60 * 24 * 60 * 60 * 1000,
        },
        secret
      );

      return jsonResponse({
        ok: true,
        uid,
        email: demoEmail,
        relaySyncToken,
        authMode: 'server_session',
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/quick-email
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/quick-email') {
      const trimmed = String(body.email || '').trim().toLowerCase();
      const customDisplayName = typeof body.displayName === 'string' ? body.displayName : undefined;
      const providedPin = typeof body.pin === 'string' ? body.pin : undefined;

      if (!trimmed) {
        return jsonResponse({ error: 'Введите адрес электронной почты' }, 400);
      }

      const cleanPin = providedPin ? providedPin.replace(/\D/g, '') : '';
      if (cleanPin && (cleanPin.length < 4 || cleanPin.length > 8)) {
        return jsonResponse({ error: 'Защитный PIN-код должен содержать от 4 до 8 цифр' }, 400);
      }

      const normalizedEmail = trimmed.includes('@') ? trimmed : `${trimmed}@mender.app`;
      const { db, sa } = await getAdminContext(env, deps);
      const uid = await deriveUidFromEmailServer(normalizedEmail);

      const [existingPub, existingPriv] = await Promise.all([
        db.getDoc(`users/${uid}`),
        db.getDoc(`users_private/${uid}`),
      ]);

      // CRITICAL SECURITY GATE:
      // Never allow Quick Email to bypass an account protected by a password or PIN!
      if (existingPriv?.passwordHash) {
        return jsonResponse(
          {
            error: 'Этот аккаунт защищён паролем. Используйте стандартный вход с паролем.',
            code: 'PASSWORD_REQUIRED',
          },
          403
        );
      }

      if (existingPriv?.pinHash && existingPriv?.pinSalt) {
        if (!cleanPin) {
          return jsonResponse(
            {
              error: 'Для входа в этот аккаунт необходимо ввести защитный PIN-код.',
              code: 'PIN_REQUIRED',
            },
            403
          );
        }
        const pinOk = await verifyPinHashServer(
          cleanPin,
          String(existingPriv.pinSalt),
          String(existingPriv.pinHash)
        );
        if (!pinOk) {
          return jsonResponse({ error: 'Неверный защитный PIN-код для этого аккаунта!' }, 401);
        }
      }

      const emailPrefix = normalizedEmail.split('@')[0] || 'user';
      const rawUsername = emailPrefix.replace(/[^a-z0-9_]/g, '_');
      const cleanUsername = (rawUsername.length >= 3 ? rawUsername : `user_${rawUsername}`).slice(0, 40);
      const resolvedName = (customDisplayName?.trim() || emailPrefix).slice(0, 80);
      const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(
        resolvedName
      )}&background=4f46e5&color=fff&bold=true`;

      if (!existingPub) {
        await db.setDoc(`users/${uid}`, {
          uid,
          displayName: resolvedName,
          username: cleanUsername,
          avatarUrl: defaultAvatar,
          bio: 'Привет! Я на связи в Mender.',
          status: 'online',
          privacyLastSeen: 'everyone',
          privacyPhoto: 'everyone',
          privacyCalls: 'everyone',
          privacyFriends: 'everyone',
          followersCount: 0,
          followingCount: 0,
          createdAt: SERVER_TIMESTAMP_SENTINEL,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        });
      } else {
        await db.setDoc(
          `users/${uid}`,
          { status: 'online', updatedAt: SERVER_TIMESTAMP_SENTINEL },
          ['status', 'updatedAt']
        );
      }

      if (!existingPriv) {
        const newSalt = cleanPin ? generateSaltHex(16) : '';
        const newHash = cleanPin ? await hashPinServer(cleanPin, newSalt) : '';
        await db.setDoc(`users_private/${uid}`, {
          uid,
          email: normalizedEmail.slice(0, 254),
          phone: '',
          pinHash: newHash,
          pinSalt: newSalt,
          darkMode: true,
          notificationsEnabled: true,
          soundEnabled: true,
          twoFactorEnabled: Boolean(newHash),
          createdAt: SERVER_TIMESTAMP_SENTINEL,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        });
      } else if (!existingPriv.pinHash && cleanPin) {
        const newSalt = generateSaltHex(16);
        const newHash = await hashPinServer(cleanPin, newSalt);
        await db.setDoc(
          `users_private/${uid}`,
          {
            pinHash: newHash,
            pinSalt: newSalt,
            twoFactorEnabled: true,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['pinHash', 'pinSalt', 'twoFactorEnabled', 'updatedAt']
        );
      }

      const customToken = await mintToken(sa, uid, {
        email_verified: true,
        mender_auth: 'quick_email',
      });

      return jsonResponse({
        customToken,
        uid,
        email: normalizedEmail,
        displayName: existingPub?.displayName || resolvedName,
        photoURL: existingPub?.avatarUrl || defaultAvatar,
        pinVerified: true,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/recovery-codes/sync (Authenticated client sync for starter-tier relay)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/recovery-codes/sync') {
      const ctx = await resolveRecoveryBackendContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, ctx.projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      if (ctx.mode === 'admin') {
        // In Admin mode, Firestore users_private is the single source of truth; return revocation check only.
        const privDoc = await ctx.db.getDoc(`users_private/${verified.uid}`).catch(() => null);
        return jsonResponse({
          ok: true,
          mode: 'admin',
          sessionsRevokedBeforeMs: Number(privDoc?.sessionsRevokedBeforeMs || 0),
          latestRecoverySessionId: String(privDoc?.latestRecoverySessionId || ''),
        });
      }

      const username = String(body.username || '').trim().replace(/^@/, '').toLowerCase();
      const email = String(body.email || '').trim().toLowerCase();
      const rawCodes = Array.isArray(body.recoveryCodes) ? (body.recoveryCodes as ServerRecoveryCodeRecord[]) : [];
      const sanitizedCodes: ServerRecoveryCodeRecord[] = rawCodes
        .filter(
          c =>
            c &&
            typeof c.id === 'string' &&
            typeof c.salt === 'string' &&
            typeof c.hint === 'string' &&
            typeof c.used === 'boolean' &&
            (c.used || (typeof c.codeHash === 'string' && c.codeHash.startsWith('pbkdf2_rc_v1$') && typeof c.tag === 'string'))
        )
        .slice(0, 10);
      const activeSessionIds = Array.isArray(body.activeSessionIds)
        ? (body.activeSessionIds as unknown[])
            .map(s => String(s || '').trim())
            .filter(s => /^[a-zA-Z0-9_-]{4,128}$/.test(s))
            .slice(0, 30)
        : [];

      const prev = ctx.accounts.get(verified.uid);
      const updated: RelaySyncedAccount = {
        uid: verified.uid,
        username: username || prev?.username || `user_${verified.uid.slice(0, 6)}`,
        email: email || prev?.email || '',
        displayName: String(body.displayName || prev?.displayName || 'Пользователь Mender').slice(0, 80),
        avatarUrl: String(body.avatarUrl || prev?.avatarUrl || '').slice(0, 2000),
        recoveryCodes: sanitizedCodes.length > 0 ? sanitizedCodes : prev?.recoveryCodes || [],
        activeSessionIds: activeSessionIds.length > 0 ? activeSessionIds : prev?.activeSessionIds || [],
        sessionsRevokedBeforeMs: prev?.sessionsRevokedBeforeMs || 0,
        latestRecoverySessionId: prev?.latestRecoverySessionId,
        updatedAtMs: Date.now(),
      };
      ctx.accounts.set(verified.uid, updated);

      return jsonResponse({
        ok: true,
        mode: 'relay',
        sessionsRevokedBeforeMs: updated.sessionsRevokedBeforeMs,
        latestRecoverySessionId: updated.latestRecoverySessionId || '',
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/delete-account (Server cleanup for deleted user account)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/delete-account') {
      const ctx = await resolveRecoveryBackendContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, ctx.projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }
      const uid = verified.uid;

      if (ctx.mode === 'relay') {
        ctx.accounts.delete(uid);
        ctx.lockouts.delete(uid);
        for (const [cid, challenge] of ctx.challenges.entries()) {
          if (challenge.uid === uid) {
            ctx.challenges.delete(cid);
          }
        }
        const relayQr = getRelayQrStore();
        for (const [sid, session] of relayQr.entries()) {
          if (session.scannedByUid === uid || session.approvedUid === uid) {
            relayQr.delete(sid);
          }
        }
        return jsonResponse({ ok: true, mode: 'relay', uid });
      }

      // Delete reciprocal connections & user subcollections first while user metadata exists
      try {
        const conns = await listSubcollectionDocsSafe(ctx.db, `users/${uid}`, 'connections', 200).catch(() => []);
        await Promise.all(
          conns.flatMap(c => {
            const peerUid = String(c.data?.peerUid || c.id || '');
            return [
              peerUid ? ctx.db.deleteDoc(`users/${peerUid}/connections/${uid}`).catch(() => {}) : Promise.resolve(),
              ctx.db.deleteDoc(`users/${uid}/connections/${c.id}`).catch(() => {}),
            ];
          })
        );
      } catch {
        // ignore
      }

      const userSubcollections = [
        'activeSessions',
        'subscriptions',
        'memberships',
        'wallpaper_configs',
        'custom_wallpapers',
        'custom_stickers',
        'profile_folders',
        'chat_folders',
        'recoveryRequests',
        'video_notifications',
        'liked_posts',
      ];
      await Promise.all(
        userSubcollections.map(async subName => {
          try {
            const docs = await listSubcollectionDocsSafe(ctx.db, `users/${uid}`, subName, 200).catch(() => []);
            await Promise.all(docs.map(d => ctx.db.deleteDoc(`users/${uid}/${subName}/${d.id}`).catch(() => {})));
          } catch {
            // ignore
          }
        })
      );

      try {
        const blocks = await listSubcollectionDocsSafe(ctx.db, `users_private/${uid}`, 'blocks', 200).catch(() => []);
        await Promise.all(blocks.map(b => ctx.db.deleteDoc(`users_private/${uid}/blocks/${b.id}`).catch(() => {})));
      } catch {
        // ignore
      }

      try {
        const [ownedChats, peerChats] = await Promise.all([
          ctx.db.runStructuredQuery('chats', 'ownerId', 'EQUAL', uid, 200).catch(() => []),
          ctx.db.runStructuredQuery('chats', 'peerUserId', 'EQUAL', uid, 200).catch(() => []),
        ]);
        const allChats = [...ownedChats, ...peerChats];
        await Promise.all(
          allChats.map(async c => {
            const chatId = String(c.chatId || '');
            const docPath = String(c._docName || (chatId ? `chats/${chatId}` : ''));
            if (!docPath) return;
            if (c.type === 'direct' || (c.ownerId === uid && Number(c.membersCount || 1) <= 1)) {
              await ctx.db.deleteDoc(docPath).catch(() => {});
            } else if (chatId && c.ownerId !== uid) {
              await ctx.db.deleteDoc(`chats/${chatId}/members/${uid}`).catch(() => {});
            }
          })
        );
      } catch {
        // ignore
      }

      try {
        const [outReqs, inReqs, userPosts, userVideos, joinReqs, qrSessions] = await Promise.all([
          ctx.db.runStructuredQuery('friend_requests', 'fromUid', 'EQUAL', uid, 200).catch(() => []),
          ctx.db.runStructuredQuery('friend_requests', 'toUid', 'EQUAL', uid, 200).catch(() => []),
          ctx.db.runStructuredQuery('posts', 'authorId', 'EQUAL', uid, 200).catch(() => []),
          ctx.db.runStructuredQuery('mender_videos', 'authorId', 'EQUAL', uid, 200).catch(() => []),
          ctx.db.runStructuredQuery('chat_join_requests', 'userId', 'EQUAL', uid, 200).catch(() => []),
          ctx.db.runStructuredQuery('qr_link_sessions', 'ownerId', 'EQUAL', uid, 200).catch(() => []),
        ]);
        await Promise.all(
          [...outReqs, ...inReqs, ...userPosts, ...userVideos, ...joinReqs, ...qrSessions]
            .map(docRow => String(docRow?._docName || ''))
            .filter(Boolean)
            .map(docPath => ctx.db.deleteDoc(docPath).catch(() => {}))
        );
      } catch {
        // ignore query errors
      }

      await Promise.all([
        ctx.db.deleteDoc(`users_private/${uid}`).catch(() => {}),
        ctx.db.deleteDoc(`users/${uid}`).catch(() => {}),
        ctx.db.deleteDoc(`auth_login_lockouts/${uid}`).catch(() => {}),
        ctx.db.deleteDoc(`auth_recovery_lockouts/${uid}`).catch(() => {}),
      ]);

      let authDeletedOnServer = false;
      if (body.deleteAuthUser === true && ctx.sa) {
        try {
          const accessToken = await getGoogleAccessToken(ctx.sa);
          const fetchFn = deps?.fetchFn || fetch;
          const delRes = await fetchFn(
            `https://identitytoolkit.googleapis.com/v1/projects/${encodeURIComponent(
              ctx.projectId
            )}/accounts:delete`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ localId: uid }),
            }
          );
          authDeletedOnServer = delRes.ok;
        } catch {
          authDeletedOnServer = false;
        }
      }

      return jsonResponse({
        ok: true,
        mode: 'admin',
        uid,
        authDeletedOnServer,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/recovery-codes/regenerate (Generates 5 unique single-use MND-XXXX-XXXX codes)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/recovery-codes/regenerate') {
      const ctx = await resolveRecoveryBackendContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация для выпуска резервных кодов' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, ctx.projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const currentPassword = String(body.currentPassword || '');
      const cleanPin = String(body.pin2FA || '').replace(/\D/g, '');
      const nowMs = Date.now();
      const { plaintextCodes, records } = await generateUniqueRecoveryCodesServer(5);

      if (ctx.mode === 'admin') {
        const privDoc = await ctx.db.getDoc(`users_private/${verified.uid}`);
        if (!privDoc) {
          return jsonResponse({ error: 'Профиль пользователя не найден' }, 404);
        }
        if (privDoc.passwordHash && privDoc.passwordSalt) {
          if (!currentPassword) {
            return jsonResponse({ error: 'Введите текущий пароль для перевыпуска резервных кодов' }, 400);
          }
          const pwdOk = await verifyPasswordHashServer(
            currentPassword,
            String(privDoc.passwordSalt),
            String(privDoc.passwordHash)
          );
          if (!pwdOk) {
            return jsonResponse({ error: 'Неверный текущий пароль!' }, 401);
          }
        } else if (privDoc.pinHash && privDoc.pinSalt) {
          if (cleanPin.length < 4) {
            return jsonResponse({ error: 'Введите текущий 2FA PIN-код' }, 400);
          }
          const pinOk = await verifyPinHashServer(
            cleanPin,
            String(privDoc.pinSalt),
            String(privDoc.pinHash)
          );
          if (!pinOk) {
            return jsonResponse({ error: 'Неверный 2FA PIN-код!' }, 401);
          }
        }

        await ctx.db.setDoc(
          `users_private/${verified.uid}`,
          {
            recoveryCodes: records,
            recoveryCodesUpdatedAtMs: nowMs,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['recoveryCodes', 'recoveryCodesUpdatedAtMs', 'updatedAt']
        );

        await ensureAndSendSecurityBotMessage(
          ctx.db,
          verified.uid,
          `🔑 Выпущены новые резервные коды восстановления (${records.length} шт.)\n• Старые резервные коды полностью аннулированы.`,
          '🔑 Обновлены резервные коды восстановления',
          'msg_rc'
        );
      } else {
        const existing = ctx.accounts.get(verified.uid);
        if (existing) {
          existing.recoveryCodes = records;
          existing.updatedAtMs = nowMs;
        }
      }

      return jsonResponse({
        ok: true,
        recoveryCodes: plaintextCodes,
        recoveryCodeHints: records.map(r => r.hint),
        updatedAtMs: nowMs,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/recovery/challenge
    // Requires BOTH @username AND (bound email OR displayName). Never leaks codes or allows single-field lookup.
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/recovery/challenge') {
      const rawUsername = String(body.username || '');
      const rawEmail = String(body.email || '');
      const rawDisplayName = String(body.displayName || '');
      const rawSecondary = String(body.secondaryValue || '');
      const rawIdentifier = String(body.identifier || '');
      const requesterDevice = sanitizeQrDeviceName(body.deviceName || 'Новое устройство');

      // Explicit guard: forbid single identifier / displayName-only / username-only recovery
      const hasSecondary = Boolean(rawEmail.trim() || rawDisplayName.trim() || rawSecondary.trim());
      if ((rawIdentifier && (!rawUsername.trim() || !hasSecondary)) || !rawUsername.trim() || !hasSecondary) {
        return jsonResponse(
          {
            error: 'Восстановление только по имени или одному @никнейму запрещено. Укажите @никнейм и имя или привязанную почту.',
            code: 'USERNAME_AND_EMAIL_REQUIRED',
          },
          400
        );
      }

      const ctx = await resolveRecoveryBackendContext(env, deps);
      const nowMs = Date.now();

      if (ctx.mode === 'admin') {
        const found = await findAccountByUsernameAndSecondaryServer(ctx.db, rawUsername, {
          email: rawEmail,
          displayName: rawDisplayName,
          secondaryValue: rawSecondary,
        });
        if (found.mismatchReason === 'invalid_input') {
          return jsonResponse(
            {
              error: 'Укажите корректный @никнейм (от 3 латинских символов) и имя профиля или привязанную почту.',
              code: 'USERNAME_AND_EMAIL_REQUIRED',
            },
            400
          );
        }
        if (!found.pubDoc || !found.privDoc || !found.uid) {
          return jsonResponse(
            { error: 'Аккаунт с таким @никнеймом и указанным именем/почтой не найден или данные не совпадают' },
            404
          );
        }

        const uid = found.uid;
        const lockoutDoc = await ctx.db.getDoc(`auth_recovery_lockouts/${uid}`).catch(() => null);
        const lockedUntilMs = Number(lockoutDoc?.lockedUntilMs || 0);
        if (lockedUntilMs > nowMs) {
          const retrySec = Math.ceil((lockedUntilMs - nowMs) / 1000);
          return jsonResponse(
            {
              error: `Восстановление временно заблокировано из-за превышения лимита попыток. Повторите через ${retrySec} сек.`,
              code: 'RECOVERY_LOCKED',
              retryAfterSeconds: retrySec,
            },
            429
          );
        }

        const sessions = await listSubcollectionDocsSafe(ctx.db, `users/${uid}`, 'activeSessions', 50).catch(
          () => []
        );
        const eligibleSessionIds = sessions
          .filter(s => s.data.status === 'active')
          .map(s => String(s.data.sessionId || s.id))
          .filter(Boolean);

        const recoveryCodesList = Array.isArray(found.privDoc.recoveryCodes)
          ? (found.privDoc.recoveryCodes as ServerRecoveryCodeRecord[])
          : [];
        const unusedRecoveryCodesCount = recoveryCodesList.filter(c => c && !c.used).length;

        const challengeId = `rec_${generateSaltHex(12)}`;
        const recoverySecret = generateSaltHex(24);
        const recoverySecretHash = await sha256Hex(recoverySecret);
        const expiresAtMs = nowMs + RECOVERY_CHALLENGE_TTL_MS;

        const challengeToken = await signRecoveryChallengeToken(
          { uid, challengeId, secretHash: recoverySecretHash, exp: expiresAtMs },
          ctx.hmacSecret
        );

        await Promise.all([
          ctx.db.setDoc(`auth_recovery_challenges/${challengeId}`, {
            challengeId,
            uid,
            username: found.username,
            email: found.email,
            recoverySecretHash,
            status: 'pending',
            eligibleSessionIds,
            requesterDevice,
            attempts: 0,
            maxAttempts: RECOVERY_MAX_ATTEMPTS,
            consumed: false,
            expiresAtMs,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          }),
          ctx.db.setDoc(`users/${uid}/recoveryRequests/${challengeId}`, {
            requestId: challengeId,
            userId: uid,
            uid,
            status: 'pending',
            deviceName: requesterDevice,
            requesterDevice,
            username: found.username,
            eligibleSessionIds,
            expiresAtMs,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
            createdAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          }),
        ]);

        await ensureAndSendSecurityBotMessage(
          ctx.db,
          uid,
          `🔐 Запрошено восстановление пароля\n• Устройство запроса: ${requesterDevice}\n• Если это вы — подтвердите запрос на этом доверенном устройстве.\n• Если это не вы — немедленно отклоните запрос!`,
          `🔐 Запрос восстановления пароля (${requesterDevice})`,
          'msg_rec_req'
        );

        return jsonResponse({
          challengeId,
          recoverySecret,
          challengeToken,
          expiresAt: expiresAtMs,
          ttlSeconds: Math.floor(RECOVERY_CHALLENGE_TTL_MS / 1000),
          hasTrustedDevices: eligibleSessionIds.length > 0,
          trustedDevicesCount: eligibleSessionIds.length,
          hasRecoveryCodes: unusedRecoveryCodesCount > 0,
          unusedRecoveryCodesCount,
          authMode: 'firebase_custom_token',
        });
      }

      // Relay fallback when FIREBASE_SERVICE_ACCOUNT_JSON is not set
      const cleanU = rawUsername.trim().replace(/^@/, '').toLowerCase();
      let cleanE = rawEmail.trim().toLowerCase();
      let cleanN = rawDisplayName.trim().toLowerCase();
      if (!cleanE && !cleanN && rawSecondary.trim()) {
        if (rawSecondary.includes('@')) cleanE = rawSecondary.trim().toLowerCase();
        else cleanN = rawSecondary.trim().toLowerCase();
      }
      const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanE);
      const nameOk = cleanN.length >= 2 && cleanN.length <= 80;
      if (!/^[a-z0-9_]{3,40}$/.test(cleanU) || (!emailOk && !nameOk)) {
        return jsonResponse(
          {
            error: 'Укажите @никнейм и имя профиля или привязанную почту. Восстановление только по имени или никнейму невозможно.',
            code: 'USERNAME_AND_EMAIL_REQUIRED',
          },
          400
        );
      }

      let matchedRelay: RelaySyncedAccount | undefined;
      for (const acc of ctx.accounts.values()) {
        if (acc.username.toLowerCase() !== cleanU) continue;
        if (emailOk && acc.email.toLowerCase() === cleanE) {
          matchedRelay = acc;
          break;
        }
        if (!emailOk && nameOk && acc.displayName.trim().toLowerCase() === cleanN) {
          matchedRelay = acc;
          break;
        }
      }
      if (!matchedRelay) {
        return jsonResponse(
          { error: 'Аккаунт с таким @никнеймом и указанным именем/почтой не найден или данные не совпадают' },
          404
        );
      }

      const lock = ctx.lockouts.get(matchedRelay.uid);
      if (lock && lock.lockedUntilMs > nowMs) {
        const retrySec = Math.ceil((lock.lockedUntilMs - nowMs) / 1000);
        return jsonResponse(
          {
            error: `Восстановление временно заблокировано. Повторите через ${retrySec} сек.`,
            code: 'RECOVERY_LOCKED',
            retryAfterSeconds: retrySec,
          },
          429
        );
      }

      const challengeId = `rec_${generateSaltHex(12)}`;
      const recoverySecret = generateSaltHex(24);
      const recoverySecretHash = await sha256Hex(recoverySecret);
      const expiresAtMs = nowMs + RECOVERY_CHALLENGE_TTL_MS;
      const challengeToken = await signRecoveryChallengeToken(
        { uid: matchedRelay.uid, challengeId, secretHash: recoverySecretHash, exp: expiresAtMs },
        ctx.hmacSecret
      );
      const unusedCount = matchedRelay.recoveryCodes.filter(c => !c.used).length;

      ctx.challenges.set(challengeId, {
        challengeId,
        uid: matchedRelay.uid,
        username: matchedRelay.username,
        email: matchedRelay.email,
        recoverySecretHash,
        status: 'pending',
        eligibleSessionIds: [...matchedRelay.activeSessionIds],
        requesterDevice,
        attempts: 0,
        maxAttempts: RECOVERY_MAX_ATTEMPTS,
        consumed: false,
        expiresAtMs,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      });

      return jsonResponse({
        challengeId,
        recoverySecret,
        challengeToken,
        expiresAt: expiresAtMs,
        ttlSeconds: Math.floor(RECOVERY_CHALLENGE_TTL_MS / 1000),
        hasTrustedDevices: matchedRelay.activeSessionIds.length > 0,
        trustedDevicesCount: matchedRelay.activeSessionIds.length,
        hasRecoveryCodes: unusedCount > 0,
        unusedRecoveryCodesCount: unusedCount,
        authMode: 'session_relay',
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/recovery/status (Requester polls trusted-device confirmation)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/recovery/status') {
      const challengeId = String(body.challengeId || '').trim();
      const recoverySecret = String(body.recoverySecret || '').trim();
      if (!/^rec_[a-f0-9]{12,64}$/.test(challengeId) || !recoverySecret) {
        return jsonResponse({ error: 'Некорректные параметры запроса восстановления' }, 400);
      }

      const ctx = await resolveRecoveryBackendContext(env, deps);
      const doc =
        ctx.mode === 'admin'
          ? await ctx.db.getDoc(`auth_recovery_challenges/${challengeId}`)
          : (ctx.challenges.get(challengeId) as Record<string, any> | undefined) || null;

      if (!doc) {
        return jsonResponse({ error: 'Запрос восстановления не найден', status: 'expired' }, 404);
      }
      if (doc.consumed || doc.status === 'consumed') {
        return jsonResponse({ status: 'consumed', attemptsLeft: 0 });
      }
      const providedHash = await sha256Hex(recoverySecret);
      if (!doc.recoverySecretHash || !constantTimeEqual(providedHash, String(doc.recoverySecretHash))) {
        return jsonResponse({ error: 'Отказано в доступе: неверный секрет запроса восстановления' }, 403);
      }
      const nowMs = Date.now();
      if (doc.status === 'expired' || nowMs > Number(doc.expiresAtMs || 0)) {
        return jsonResponse({ status: 'expired', expiresAt: Number(doc.expiresAtMs || 0), attemptsLeft: 0 });
      }
      const attempts = Number(doc.attempts || 0);
      const maxAttempts = Number(doc.maxAttempts || RECOVERY_MAX_ATTEMPTS);
      return jsonResponse({
        status: String(doc.status || 'pending'),
        expiresAt: Number(doc.expiresAtMs || 0),
        attemptsLeft: Math.max(0, maxAttempts - attempts),
        verifiedMethod: doc.verifiedMethod || undefined,
        approvedDevice: doc.approvedDevice || undefined,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/recovery/device-respond
    // Pre-authorized trusted device approves or rejects password recovery.
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/recovery/device-respond') {
      const ctx = await resolveRecoveryBackendContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация на доверенном устройстве' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, ctx.projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен доверенного устройства' }, 401);
      }

      const challengeId = String(body.challengeId || '').trim();
      const decision = body.decision === 'approve' || body.decision === 'reject' ? body.decision : '';
      const sessionId = String(body.sessionId || '').trim();
      const deviceName = sanitizeQrDeviceName(body.deviceName || 'Доверенное устройство');

      if (!/^rec_[a-f0-9]{12,64}$/.test(challengeId) || !decision) {
        return jsonResponse({ error: 'Некорректные параметры ответа устройства' }, 400);
      }

      const nowMs = Date.now();

      if (ctx.mode === 'admin') {
        const meta = await readDocWithMeta(ctx.db, `auth_recovery_challenges/${challengeId}`);
        if (!meta) {
          return jsonResponse({ error: 'Запрос восстановления не найден' }, 404);
        }
        const doc = meta.data;
        if (String(doc.uid) !== verified.uid) {
          return jsonResponse({ error: 'Нельзя подтверждать или отклонять чужой запрос восстановления' }, 403);
        }
        if (doc.consumed || doc.status === 'consumed') {
          return jsonResponse({ error: 'Запрос восстановления уже использован', status: 'consumed' }, 410);
        }
        if (doc.status === 'rejected') {
          return jsonResponse({ error: 'Этот запрос уже отклонён', status: 'rejected' }, 409);
        }
        if (doc.status === 'locked') {
          return jsonResponse({ error: 'Запрос заблокирован из-за попыток перебора', status: 'locked' }, 429);
        }
        if (nowMs > Number(doc.expiresAtMs || 0)) {
          return jsonResponse({ error: 'Срок действия запроса восстановления истёк', status: 'expired' }, 410);
        }

        // Enforce pre-authorized trusted device requirement:
        const eligibleSessionIds = Array.isArray(doc.eligibleSessionIds)
          ? (doc.eligibleSessionIds as string[])
          : [];
        if (!sessionId || !eligibleSessionIds.includes(sessionId)) {
          return jsonResponse(
            {
              error: 'Только ранее авторизованное доверенное устройство может подтвердить восстановление',
              code: 'UNTRUSTED_DEVICE_SESSION',
            },
            403
          );
        }
        const sessionDoc = await ctx.db
          .getDoc(`users/${verified.uid}/activeSessions/${sessionId}`)
          .catch(() => null);
        if (!sessionDoc || sessionDoc.status !== 'active') {
          return jsonResponse(
            {
              error: 'Эта сессия устройства недействительна или была завершена',
              code: 'UNTRUSTED_DEVICE_SESSION',
            },
            403
          );
        }

        const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
        await Promise.all([
          ctx.db.setDoc(
            `auth_recovery_challenges/${challengeId}`,
            {
              status: nextStatus,
              verifiedMethod: decision === 'approve' ? 'trusted_device' : '',
              approvedSessionId: decision === 'approve' ? sessionId : '',
              approvedDevice: decision === 'approve' ? deviceName : '',
              rejectedDevice: decision === 'reject' ? deviceName : '',
              respondedAtMs: nowMs,
              updatedAtMs: nowMs,
            },
            [
              'status',
              'verifiedMethod',
              'approvedSessionId',
              'approvedDevice',
              'rejectedDevice',
              'respondedAtMs',
              'updatedAtMs',
            ],
            meta.updateTime ? { updateTime: meta.updateTime } : undefined
          ),
          ctx.db.setDoc(
            `users/${verified.uid}/recoveryRequests/${challengeId}`,
            {
              status: nextStatus,
              respondedAtMs: nowMs,
              updatedAtMs: nowMs,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
            ['status', 'respondedAtMs', 'updatedAtMs', 'updatedAt']
          ),
        ]);

        if (decision === 'reject') {
          await ensureAndSendSecurityBotMessage(
            ctx.db,
            verified.uid,
            `🚨 Запрос восстановления пароля отклонён доверенным устройством\n• Отклонило устройство: ${deviceName}\n• Рекомендуем сменить пароль, если запрос отправляли не вы.`,
            '🚨 Запрос восстановления отклонён',
            'msg_rec_rej'
          );
        }

        return jsonResponse({ ok: true, status: nextStatus, challengeId });
      }

      const ch = ctx.challenges.get(challengeId);
      if (!ch) return jsonResponse({ error: 'Запрос не найден' }, 404);
      if (ch.uid !== verified.uid) {
        return jsonResponse({ error: 'Нельзя подтверждать чужой запрос восстановления' }, 403);
      }
      if (ch.consumed || ch.status === 'consumed') {
        return jsonResponse({ error: 'Запрос уже использован' }, 410);
      }
      if (nowMs > ch.expiresAtMs) {
        return jsonResponse({ error: 'Срок действия запроса истёк' }, 410);
      }
      if (!sessionId || !ch.eligibleSessionIds.includes(sessionId)) {
        return jsonResponse(
          { error: 'Только ранее авторизованное доверенное устройство может подтвердить восстановление' },
          403
        );
      }
      ch.status = decision === 'approve' ? 'approved' : 'rejected';
      if (decision === 'approve') {
        ch.verifiedMethod = 'trusted_device';
        ch.approvedSessionId = sessionId;
        ch.approvedDevice = deviceName;
      } else {
        ch.rejectedDevice = deviceName;
      }
      ch.respondedAtMs = nowMs;
      ch.updatedAtMs = nowMs;
      return jsonResponse({ ok: true, status: ch.status, challengeId });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/recovery/verify-code (Verifies single-use MND-XXXX-XXXX backup code)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/recovery/verify-code') {
      const challengeId = String(body.challengeId || '').trim();
      const recoverySecret = String(body.recoverySecret || '').trim();
      const rawCode = String(body.recoveryCode || '').trim();

      if (!/^rec_[a-f0-9]{12,64}$/.test(challengeId) || !recoverySecret) {
        return jsonResponse({ error: 'Некорректные параметры проверки кода' }, 400);
      }
      const normalizedCode = normalizeRecoveryCodeServer(rawCode);
      if (!normalizedCode) {
        return jsonResponse({ error: 'Введите резервный код формата MND-XXXX-XXXX' }, 400);
      }

      const ctx = await resolveRecoveryBackendContext(env, deps);
      const nowMs = Date.now();

      const verifyAgainstRecords = async (
        uid: string,
        records: ServerRecoveryCodeRecord[],
        challengeDoc: Record<string, any>,
        updateChallenge: (patch: Record<string, unknown>, fields: string[]) => Promise<void>,
        setLockout: (attempts: number, lockedUntilMs: number) => Promise<void>,
        notifySecurity?: (text: string, preview: string) => Promise<void>
      ) => {
        if (challengeDoc.consumed || challengeDoc.status === 'consumed') {
          return jsonResponse({ error: 'Этот запрос восстановления уже использован', code: 'RECOVERY_ALREADY_USED' }, 410);
        }
        if (challengeDoc.status === 'rejected') {
          return jsonResponse({ error: 'Запрос восстановления отклонён владельцем аккаунта', code: 'RECOVERY_REJECTED' }, 403);
        }
        if (nowMs > Number(challengeDoc.expiresAtMs || 0)) {
          return jsonResponse({ error: 'Срок действия запроса восстановления истёк', code: 'RECOVERY_EXPIRED' }, 410);
        }
        const prevAttempts = Number(challengeDoc.attempts || 0);
        const maxAttempts = Number(challengeDoc.maxAttempts || RECOVERY_MAX_ATTEMPTS);
        if (challengeDoc.status === 'locked' || prevAttempts >= maxAttempts) {
          return jsonResponse(
            {
              error: 'Превышен лимит попыток подбора кода (5 из 5). Восстановление заблокировано на 15 минут.',
              code: 'RECOVERY_LOCKED',
              attemptsLeft: 0,
            },
            429
          );
        }

        const matched = isValidRecoveryCodeFormatServer(normalizedCode)
          ? await findMatchingRecoveryCodeServer(normalizedCode, records)
          : null;

        if (!matched) {
          const nextAttempts = prevAttempts + 1;
          const attemptsLeft = Math.max(0, maxAttempts - nextAttempts);
          const locked = nextAttempts >= maxAttempts;
          await updateChallenge(
            {
              attempts: nextAttempts,
              status: locked ? 'locked' : challengeDoc.status,
              consumed: locked ? true : Boolean(challengeDoc.consumed),
              updatedAtMs: nowMs,
            },
            ['attempts', 'status', 'consumed', 'updatedAtMs']
          );
          if (locked) {
            await setLockout(nextAttempts, nowMs + RECOVERY_LOCKOUT_MS);
            if (notifySecurity) {
              await notifySecurity(
                '🚨 Зафиксированы 5 неудачных попыток ввода резервного кода MND-XXXX-XXXX. Восстановление заблокировано на 15 минут.',
                '🚨 Блокировка восстановления (5 неверных кодов)'
              );
            }
            return jsonResponse(
              {
                error: 'Неверный код. Лимит 5 попыток исчерпан — восстановление заблокировано на 15 минут.',
                code: 'RECOVERY_LOCKED',
                attemptsLeft: 0,
              },
              429
            );
          }
          return jsonResponse(
            {
              error: `Неверный или уже использованный резервный код! Осталось попыток: ${attemptsLeft}`,
              code: 'INVALID_RECOVERY_CODE',
              attemptsLeft,
            },
            401
          );
        }

        await updateChallenge(
          {
            status: 'approved',
            verifiedMethod: 'recovery_code',
            verifiedCodeId: matched.id,
            respondedAtMs: nowMs,
            updatedAtMs: nowMs,
          },
          ['status', 'verifiedMethod', 'verifiedCodeId', 'respondedAtMs', 'updatedAtMs']
        );

        return jsonResponse({
          ok: true,
          status: 'approved',
          verifiedMethod: 'recovery_code',
          codeHint: matched.hint,
        });
      };

      if (ctx.mode === 'admin') {
        const meta = await readDocWithMeta(ctx.db, `auth_recovery_challenges/${challengeId}`);
        if (!meta) return jsonResponse({ error: 'Запрос восстановления не найден' }, 404);
        const doc = meta.data;
        const providedHash = await sha256Hex(recoverySecret);
        if (!doc.recoverySecretHash || !constantTimeEqual(providedHash, String(doc.recoverySecretHash))) {
          return jsonResponse({ error: 'Отказано в доступе: неверный секрет запроса' }, 403);
        }
        const uid = String(doc.uid);
        const lockoutDoc = await ctx.db.getDoc(`auth_recovery_lockouts/${uid}`).catch(() => null);
        if (Number(lockoutDoc?.lockedUntilMs || 0) > nowMs) {
          const retrySec = Math.ceil((Number(lockoutDoc!.lockedUntilMs) - nowMs) / 1000);
          return jsonResponse(
            {
              error: `Восстановление заблокировано от перебора. Повторите через ${retrySec} сек.`,
              code: 'RECOVERY_LOCKED',
            },
            429
          );
        }
        const privDoc = await ctx.db.getDoc(`users_private/${uid}`);
        const records = Array.isArray(privDoc?.recoveryCodes)
          ? (privDoc!.recoveryCodes as ServerRecoveryCodeRecord[])
          : [];

        return await verifyAgainstRecords(
          uid,
          records,
          doc,
          async (patch, fields) => {
            await Promise.all([
              ctx.db.setDoc(
                `auth_recovery_challenges/${challengeId}`,
                patch,
                fields,
                meta.updateTime ? { updateTime: meta.updateTime } : undefined
              ),
              ctx.db
                .setDoc(`users/${uid}/recoveryRequests/${challengeId}`, { status: patch.status, updatedAtMs: nowMs }, [
                  'status',
                  'updatedAtMs',
                ])
                .catch(() => {}),
            ]);
          },
          async (attempts, lockedUntilMs) => {
            await ctx.db
              .setDoc(`auth_recovery_lockouts/${uid}`, {
                uid,
                attempts,
                lockedUntilMs,
                updatedAtMs: nowMs,
              })
              .catch(() => {});
          },
          async (text, preview) => {
            await ensureAndSendSecurityBotMessage(ctx.db, uid, text, preview, 'msg_rec_lock');
          }
        );
      }

      const ch = ctx.challenges.get(challengeId);
      if (!ch) return jsonResponse({ error: 'Запрос восстановления не найден' }, 404);
      const providedHash = await sha256Hex(recoverySecret);
      if (!constantTimeEqual(providedHash, ch.recoverySecretHash)) {
        return jsonResponse({ error: 'Отказано в доступе: неверный секрет запроса' }, 403);
      }
      const acc = ctx.accounts.get(ch.uid);
      if (!acc) return jsonResponse({ error: 'Аккаунт не найден' }, 404);
      const lock = ctx.lockouts.get(ch.uid);
      if (lock && lock.lockedUntilMs > nowMs) {
        return jsonResponse({ error: 'Восстановление заблокировано на 15 минут', code: 'RECOVERY_LOCKED' }, 429);
      }
      return await verifyAgainstRecords(
        ch.uid,
        acc.recoveryCodes,
        ch,
        async patch => {
          Object.assign(ch, patch);
        },
        async (attempts, lockedUntilMs) => {
          ctx.lockouts.set(ch.uid, { uid: ch.uid, attempts, lockedUntilMs, updatedAtMs: nowMs });
        }
      );
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/recovery/reset
    // Sets new password, invalidates used recovery code, revokes all other sessions except new one, notifies user.
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/recovery/reset') {
      const challengeId = String(body.challengeId || '').trim();
      const recoverySecret = String(body.recoverySecret || '').trim();
      const challengeToken = String(body.challengeToken || '').trim();
      const rawUsername = String(body.username || '');
      const rawEmail = String(body.email || '');
      const rawDisplayName = String(body.displayName || '');
      const rawSecondary = String(body.secondaryValue || '');
      const rawRecoveryCode = String(body.recoveryCode || '').trim();
      const newPassword = String(body.newPassword || '');
      const confirmPassword = String(body.confirmPassword || '');
      const requestedNewSessionId = String(body.newSessionId || '').trim();
      const deviceName = sanitizeQrDeviceName(body.deviceName || 'Новое устройство');

      if (!/^rec_[a-f0-9]{12,64}$/.test(challengeId) || !recoverySecret || !challengeToken) {
        return jsonResponse({ error: 'Срок действия проверки истёк. Начните восстановление заново.' }, 400);
      }

      const ctx = await resolveRecoveryBackendContext(env, deps);
      const tokenData = await verifyRecoveryChallengeToken(challengeToken, ctx.hmacSecret);
      const nowMs = Date.now();
      if (!tokenData || tokenData.challengeId !== challengeId || nowMs > tokenData.exp) {
        return jsonResponse({ error: 'Срок действия запроса восстановления истёк. Начните заново.' }, 410);
      }

      const providedSecretHash = await sha256Hex(recoverySecret);
      if (!constantTimeEqual(providedSecretHash, tokenData.secretHash)) {
        return jsonResponse({ error: 'Отказано в доступе: неверный секрет запроса' }, 403);
      }

      const newSessionId = /^[a-zA-Z0-9_-]{6,128}$/.test(requestedNewSessionId)
        ? requestedNewSessionId
        : `sess_rec_${generateSaltHex(8)}`;

      if (ctx.mode === 'admin') {
        const found = await findAccountByUsernameAndSecondaryServer(ctx.db, rawUsername, {
          email: rawEmail,
          displayName: rawDisplayName,
          secondaryValue: rawSecondary,
        });
        if (!found.pubDoc || !found.privDoc || found.uid !== tokenData.uid) {
          return jsonResponse(
            { error: 'Никнейм и имя/почта не совпадают с запросом восстановления!' },
            403
          );
        }

        const uid = found.uid;
        const lockoutDoc = await ctx.db.getDoc(`auth_recovery_lockouts/${uid}`).catch(() => null);
        if (Number(lockoutDoc?.lockedUntilMs || 0) > nowMs) {
          return jsonResponse(
            { error: 'Восстановление временно заблокировано из-за превышения лимита попыток', code: 'RECOVERY_LOCKED' },
            429
          );
        }

        const meta = await readDocWithMeta(ctx.db, `auth_recovery_challenges/${challengeId}`);
        if (!meta) {
          return jsonResponse({ error: 'Запрос восстановления не найден' }, 404);
        }
        const ch = meta.data;
        if (ch.consumed || ch.status === 'consumed') {
          return jsonResponse(
            { error: 'Этот запрос восстановления уже использован (повторный сброс запрещён).', code: 'RECOVERY_ALREADY_USED' },
            410
          );
        }
        if (ch.status === 'rejected') {
          return jsonResponse({ error: 'Запрос отклонён доверенным устройством' }, 403);
        }
        if (ch.status === 'locked') {
          return jsonResponse({ error: 'Запрос заблокирован из-за попыток перебора', code: 'RECOVERY_LOCKED' }, 429);
        }
        if (nowMs > Number(ch.expiresAtMs || 0)) {
          return jsonResponse({ error: 'Срок действия запроса восстановления истёк' }, 410);
        }
        if (!constantTimeEqual(providedSecretHash, String(ch.recoverySecretHash || ''))) {
          return jsonResponse({ error: 'Несоответствие секрета восстановления' }, 403);
        }

        const existingCodes = Array.isArray(found.privDoc.recoveryCodes)
          ? (found.privDoc.recoveryCodes as ServerRecoveryCodeRecord[])
          : [];
        let usedCodeIdToInvalidate = '';
        let verifiedMethodLabel = '';

        if (ch.status === 'approved' && ch.verifiedMethod === 'trusted_device') {
          verifiedMethodLabel = `Доверенное устройство (${String(ch.approvedDevice || 'Подтверждённое устройство')})`;
        } else if (ch.status === 'approved' && ch.verifiedMethod === 'recovery_code' && ch.verifiedCodeId) {
          const targetCode = existingCodes.find(c => c.id === ch.verifiedCodeId && !c.used);
          if (!targetCode) {
            return jsonResponse(
              { error: 'Этот резервный код уже был использован или аннулирован', code: 'RECOVERY_CODE_USED' },
              410
            );
          }
          usedCodeIdToInvalidate = targetCode.id;
          verifiedMethodLabel = `Резервный код (${targetCode.hint})`;
        } else if (rawRecoveryCode) {
          const norm = normalizeRecoveryCodeServer(rawRecoveryCode);
          const matched = isValidRecoveryCodeFormatServer(norm)
            ? await findMatchingRecoveryCodeServer(norm, existingCodes)
            : null;
          if (!matched) {
            const nextAttempts = Number(ch.attempts || 0) + 1;
            const locked = nextAttempts >= Number(ch.maxAttempts || RECOVERY_MAX_ATTEMPTS);
            await ctx.db.setDoc(
              `auth_recovery_challenges/${challengeId}`,
              {
                attempts: nextAttempts,
                status: locked ? 'locked' : ch.status,
                consumed: locked,
                updatedAtMs: nowMs,
              },
              ['attempts', 'status', 'consumed', 'updatedAtMs'],
              meta.updateTime ? { updateTime: meta.updateTime } : undefined
            );
            if (locked) {
              await ctx.db
                .setDoc(`auth_recovery_lockouts/${uid}`, {
                  uid,
                  attempts: nextAttempts,
                  lockedUntilMs: nowMs + RECOVERY_LOCKOUT_MS,
                  updatedAtMs: nowMs,
                })
                .catch(() => {});
              return jsonResponse(
                { error: 'Лимит 5 попыток исчерпан — восстановление заблокировано на 15 минут', code: 'RECOVERY_LOCKED' },
                429
              );
            }
            return jsonResponse({ error: 'Неверный или уже использованный резервный код MND-XXXX-XXXX' }, 401);
          }
          usedCodeIdToInvalidate = matched.id;
          verifiedMethodLabel = `Резервный код (${matched.hint})`;
        } else {
          return jsonResponse(
            {
              error: 'Подтвердите восстановление на доверенном устройстве или введите резервный код MND-XXXX-XXXX',
              code: 'VERIFICATION_REQUIRED',
            },
            403
          );
        }

        const strengthErr = validateStrongPasswordServer(newPassword, found.username);
        if (strengthErr) {
          return jsonResponse({ error: strengthErr }, 400);
        }
        if (newPassword !== confirmPassword) {
          return jsonResponse({ error: 'Новый пароль и подтверждение не совпадают!' }, 400);
        }
        if (found.privDoc.passwordHash && found.privDoc.passwordSalt) {
          const sameAsOld = await verifyPasswordHashServer(
            newPassword,
            String(found.privDoc.passwordSalt),
            String(found.privDoc.passwordHash)
          );
          if (sameAsOld) {
            return jsonResponse({ error: 'Новый пароль не должен совпадать со старым паролем!' }, 400);
          }
        }

        const passwordSalt = generateSaltHex(16);
        const passwordHash = await hashPasswordServer(newPassword, passwordSalt);

        // Invalidate the used recovery code permanently (erase hash/tag and mark used=true)
        const updatedRecoveryCodes = existingCodes.map(c =>
          c.id === usedCodeIdToInvalidate
            ? {
                ...c,
                used: true,
                usedAtMs: nowMs,
                codeHash: '',
                tag: '',
              }
            : c
        );

        // Revoke ALL other active sessions except the new sessionId
        const existingSessions = await listSubcollectionDocsSafe(ctx.db, `users/${uid}`, 'activeSessions', 100).catch(
          () => []
        );
        let revokedSessionsCount = 0;
        const revokeOps: Array<Promise<void>> = [];
        for (const sess of existingSessions) {
          const sid = String(sess.data.sessionId || sess.id);
          if (!sid || sid === newSessionId || sess.data.status === 'terminated') continue;
          revokedSessionsCount++;
          revokeOps.push(
            ctx.db
              .setDoc(
                `users/${uid}/activeSessions/${sid}`,
                {
                  ...sess.data,
                  sessionId: sid,
                  status: 'terminated',
                  isCurrent: false,
                  terminatedAtMs: nowMs,
                  terminatedReason: 'password_recovery',
                  updatedAt: SERVER_TIMESTAMP_SENTINEL,
                },
                ['status', 'isCurrent', 'terminatedAtMs', 'terminatedReason', 'updatedAt']
              )
              .catch(() => {})
          );
        }

        const remainingRecoveryCodesCount = updatedRecoveryCodes.filter(c => !c.used).length;

        await Promise.all([
          ...revokeOps,
          ctx.db.setDoc(
            `users/${uid}/activeSessions/${newSessionId}`,
            {
              sessionId: newSessionId,
              uid,
              deviceName,
              status: 'active',
              isCurrent: true,
              recoveredSession: true,
              createdAtMs: nowMs,
              lastActiveAtMs: nowMs,
              createdAt: SERVER_TIMESTAMP_SENTINEL,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            }
          ),
          ctx.db.setDoc(
            `users_private/${uid}`,
            {
              passwordHash,
              passwordSalt,
              recoveryCodes: updatedRecoveryCodes,
              sessionsRevokedBeforeMs: nowMs,
              latestRecoverySessionId: newSessionId,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
            [
              'passwordHash',
              'passwordSalt',
              'recoveryCodes',
              'sessionsRevokedBeforeMs',
              'latestRecoverySessionId',
              'updatedAt',
            ]
          ),
          ctx.db.setDoc(
            `users/${uid}`,
            { status: 'online', updatedAt: SERVER_TIMESTAMP_SENTINEL },
            ['status', 'updatedAt']
          ),
          ctx.db.setDoc(
            `auth_recovery_challenges/${challengeId}`,
            {
              status: 'consumed',
              consumed: true,
              consumedAtMs: nowMs,
              recoverySecretHash: '',
              updatedAtMs: nowMs,
            },
            ['status', 'consumed', 'consumedAtMs', 'recoverySecretHash', 'updatedAtMs'],
            meta.updateTime ? { updateTime: meta.updateTime } : undefined
          ),
          ctx.db
            .setDoc(
              `users/${uid}/recoveryRequests/${challengeId}`,
              { status: 'consumed', updatedAtMs: nowMs, updatedAt: SERVER_TIMESTAMP_SENTINEL },
              ['status', 'updatedAtMs', 'updatedAt']
            )
            .catch(() => {}),
          ctx.db
            .setDoc(`auth_login_lockouts/${uid}`, {
              uid,
              attempts: 0,
              lockedUntilMs: 0,
              updatedAtMs: nowMs,
            })
            .catch(() => {}),
          ctx.db
            .setDoc(`auth_recovery_lockouts/${uid}`, {
              uid,
              attempts: 0,
              lockedUntilMs: 0,
              updatedAtMs: nowMs,
            })
            .catch(() => {}),
        ]);

        await ensureAndSendSecurityBotMessage(
          ctx.db,
          uid,
          `🛡️ Пароль аккаунта успешно изменён после восстановления\n` +
            `• Способ подтверждения: ${verifiedMethodLabel}\n` +
            `• Новое устройство: ${deviceName}\n` +
            `• Отозвано прежних активных сеансов: ${revokedSessionsCount}\n` +
            `${usedCodeIdToInvalidate ? '• Использованный резервный код аннулирован (осталось: ' + remainingRecoveryCodesCount + ')' : '• Все сторонние устройства автоматически разлогинены'}`,
          `🛡️ Пароль восстановлен • отозвано сеансов: ${revokedSessionsCount}`,
          'msg_rec_done'
        );

        const customToken = await mintToken(ctx.sa, uid, {
          email_verified: true,
          mender_auth: 'recovery_reset',
          session_id: newSessionId,
        });

        return jsonResponse({
          customToken,
          uid,
          email: found.email,
          displayName: found.pubDoc.displayName,
          photoURL: found.pubDoc.avatarUrl,
          sessionId: newSessionId,
          revokedSessionsCount,
          remainingRecoveryCodesCount,
        });
      }

      // Relay fallback when server lacks Service Account JSON
      const ch = ctx.challenges.get(challengeId);
      if (!ch || ch.uid !== tokenData.uid) {
        return jsonResponse({ error: 'Запрос восстановления не найден' }, 404);
      }
      if (ch.consumed || ch.status === 'consumed') {
        return jsonResponse({ error: 'Запрос уже использован', code: 'RECOVERY_ALREADY_USED' }, 410);
      }
      if (ch.status !== 'approved') {
        return jsonResponse({ error: 'Сначала подтвердите восстановление через доверенное устройство или код', code: 'VERIFICATION_REQUIRED' }, 403);
      }
      const acc = ctx.accounts.get(ch.uid);
      if (!acc) return jsonResponse({ error: 'Аккаунт не найден' }, 404);

      const strengthErr = validateStrongPasswordServer(newPassword, acc.username);
      if (strengthErr) return jsonResponse({ error: strengthErr }, 400);
      if (newPassword !== confirmPassword) {
        return jsonResponse({ error: 'Новый пароль и подтверждение не совпадают!' }, 400);
      }

      if (ch.verifiedMethod === 'recovery_code' && ch.verifiedCodeId) {
        acc.recoveryCodes = acc.recoveryCodes.map(c =>
          c.id === ch.verifiedCodeId ? { ...c, used: true, usedAtMs: nowMs, codeHash: '', tag: '' } : c
        );
      }
      const revokedCount = acc.activeSessionIds.filter(s => s !== newSessionId).length;
      acc.activeSessionIds = [newSessionId];
      acc.sessionsRevokedBeforeMs = nowMs;
      acc.latestRecoverySessionId = newSessionId;
      acc.updatedAtMs = nowMs;

      ch.consumed = true;
      ch.status = 'consumed';
      ch.consumedAtMs = nowMs;
      ch.recoverySecretHash = '';

      return jsonResponse({
        ok: true,
        authMode: 'session_relay',
        uid: acc.uid,
        email: acc.email,
        displayName: acc.displayName,
        photoURL: acc.avatarUrl,
        sessionId: newSessionId,
        revokedSessionsCount: revokedCount,
        remainingRecoveryCodesCount: acc.recoveryCodes.filter(c => !c.used).length,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/qr/create (Desktop creates ephemeral short-lived QR challenge)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/qr/create') {
      const deviceName = sanitizeQrDeviceName(body.deviceName);
      const ctx = await resolveQrBackendContext(env, deps);

      const sessionId = `qr_${generateSaltHex(16)}`;
      const desktopSecret = generateSaltHex(32);
      const qrNonce = generateSaltHex(16);
      const nowMs = Date.now();
      const expiresAtMs = nowMs + QR_LINK_TTL_MS;

      const [desktopSecretHash, qrNonceHash] = await Promise.all([
        sha256Hex(desktopSecret),
        sha256Hex(qrNonce),
      ]);

      const qrToken = await signQrLinkToken(
        {
          v: 1,
          t: 'mender_qr_link',
          sid: sessionId,
          nonce: qrNonce,
          exp: expiresAtMs,
        },
        ctx.hmacSecret
      );

      if (ctx.mode === 'admin') {
        await ctx.db.setDoc(
          `qr_link_sessions/${sessionId}`,
          {
            sessionId,
            status: 'pending',
            deviceName,
            desktopSecretHash,
            qrNonceHash,
            scannedByUid: '',
            approvedUid: '',
            expiresAtMs,
            createdAtMs: nowMs,
            createdAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          undefined,
          { exists: false }
        );
      } else {
        pruneExpiredRelaySessions(ctx.store, nowMs);
        ctx.store.set(sessionId, {
          sessionId,
          status: 'pending',
          deviceName,
          desktopSecretHash,
          qrNonceHash,
          scannedByUid: '',
          approvedUid: '',
          expiresAtMs,
          createdAtMs: nowMs,
        });
      }

      return jsonResponse({
        sessionId,
        desktopSecret,
        qrPayload: `mender://link?token=${encodeURIComponent(qrToken)}`,
        expiresAt: expiresAtMs,
        ttlSeconds: Math.floor(QR_LINK_TTL_MS / 1000),
        authMode: ctx.mode === 'admin' ? 'firebase_custom_token' : 'session_relay',
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/qr/status (Desktop polls with desktopSecret & consumes approved token once)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/qr/status') {
      const sessionId = String(body.sessionId || '').trim();
      const desktopSecret = String(body.desktopSecret || '').trim();

      if (!/^[a-zA-Z0-9_-]{8,128}$/.test(sessionId) || !desktopSecret) {
        return jsonResponse({ error: 'Некорректные параметры QR-сессии' }, 400);
      }

      const ctx = await resolveQrBackendContext(env, deps);
      const meta =
        ctx.mode === 'admin'
          ? await readDocWithMeta(ctx.db, `qr_link_sessions/${sessionId}`)
          : ctx.store.has(sessionId)
          ? { data: ctx.store.get(sessionId)! as Record<string, any>, updateTime: undefined }
          : null;

      if (!meta) {
        return jsonResponse({ error: 'QR-сессия не найдена или удалена', status: 'expired' }, 404);
      }

      const doc = meta.data;
      if (doc.status === 'consumed') {
        return jsonResponse(
          { error: 'Этот QR-код уже использован (защита от повторного входа)', status: 'consumed' },
          410
        );
      }

      const providedHash = await sha256Hex(desktopSecret);
      if (!doc.desktopSecretHash || !constantTimeEqual(providedHash, String(doc.desktopSecretHash))) {
        return jsonResponse({ error: 'Отказано в доступе: неверный секрет устройства' }, 403);
      }

      if (doc.status === 'cancelled') {
        return jsonResponse({ status: 'cancelled' });
      }

      const nowMs = Date.now();
      const expiresAtMs = Number(doc.expiresAtMs || 0);
      if (doc.status === 'expired' || nowMs > expiresAtMs) {
        if (doc.status === 'pending' || doc.status === 'scanned' || doc.status === 'awaiting_code') {
          if (ctx.mode === 'admin') {
            await ctx.db
              .setDoc(
                `qr_link_sessions/${sessionId}`,
                { status: 'expired', qrNonceHash: '', qrCodeHash: '', updatedAt: SERVER_TIMESTAMP_SENTINEL },
                ['status', 'qrNonceHash', 'qrCodeHash', 'updatedAt'],
                meta.updateTime ? { updateTime: meta.updateTime } : undefined
              )
              .catch(() => {});
          } else {
            const cur = ctx.store.get(sessionId);
            if (cur) {
              cur.status = 'expired';
              cur.qrNonceHash = '';
              cur.qrCodeHash = '';
              cur.sessionProfile = undefined;
            }
          }
        }
        return jsonResponse({ status: 'expired', expiresAt: expiresAtMs });
      }

      if (doc.status === 'pending') {
        return jsonResponse({ status: 'pending', expiresAt: expiresAtMs });
      }

      if (doc.status === 'scanned') {
        return jsonResponse({
          status: 'scanned',
          expiresAt: expiresAtMs,
          scannedAt: Number(doc.scannedAtMs || nowMs),
        });
      }

      if (doc.status === 'awaiting_code') {
        const attempts = Number(doc.qrCodeAttempts || 0);
        return jsonResponse({
          status: 'awaiting_code',
          requires6DigitCode: true,
          expiresAt: expiresAtMs,
          attemptsLeft: Math.max(0, QR_CODE_MAX_ATTEMPTS - attempts),
        });
      }

      if (doc.status === 'approved') {
        return issueApprovedQrSessionResponse({
          ctx,
          sessionId,
          doc,
          updateTime: meta.updateTime,
          nowMs,
          mintToken,
        });
      }

      return jsonResponse({ status: 'expired' });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/qr/verify-code (Desktop verifies 6-digit code & consumes session once)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/qr/verify-code') {
      const sessionId = String(body.sessionId || '').trim();
      const desktopSecret = String(body.desktopSecret || '').trim();
      const cleanCode = String(body.code || '').replace(/\D/g, '');

      if (!/^[a-zA-Z0-9_-]{8,128}$/.test(sessionId) || !desktopSecret) {
        return jsonResponse({ error: 'Некорректные параметры QR-сессии' }, 400);
      }
      if (!/^\d{6}$/.test(cleanCode)) {
        return jsonResponse({ error: 'Введите 6-значный код подтверждения с телефона' }, 400);
      }

      const ctx = await resolveQrBackendContext(env, deps);
      const meta =
        ctx.mode === 'admin'
          ? await readDocWithMeta(ctx.db, `qr_link_sessions/${sessionId}`)
          : ctx.store.has(sessionId)
          ? { data: ctx.store.get(sessionId)! as Record<string, any>, updateTime: undefined }
          : null;

      if (!meta) {
        return jsonResponse({ error: 'QR-сессия не найдена или удалена', status: 'expired' }, 404);
      }

      const doc = meta.data;
      if (doc.status === 'consumed') {
        return jsonResponse(
          { error: 'Этот QR-код уже использован (защита от повторного входа)', status: 'consumed' },
          410
        );
      }

      const providedSecretHash = await sha256Hex(desktopSecret);
      if (!doc.desktopSecretHash || !constantTimeEqual(providedSecretHash, String(doc.desktopSecretHash))) {
        return jsonResponse({ error: 'Отказано в доступе: неверный секрет устройства' }, 403);
      }

      if (doc.status === 'cancelled') {
        return jsonResponse({ error: 'Привязка устройства была отменена', status: 'cancelled' }, 410);
      }

      const nowMs = Date.now();
      const expiresAtMs = Number(doc.expiresAtMs || 0);
      if (doc.status === 'expired' || nowMs > expiresAtMs) {
        if (ctx.mode === 'admin') {
          await ctx.db
            .setDoc(
              `qr_link_sessions/${sessionId}`,
              { status: 'expired', qrNonceHash: '', qrCodeHash: '', updatedAt: SERVER_TIMESTAMP_SENTINEL },
              ['status', 'qrNonceHash', 'qrCodeHash', 'updatedAt'],
              meta.updateTime ? { updateTime: meta.updateTime } : undefined
            )
            .catch(() => {});
        } else {
          const cur = ctx.store.get(sessionId);
          if (cur) {
            cur.status = 'expired';
            cur.qrNonceHash = '';
            cur.qrCodeHash = '';
            cur.sessionProfile = undefined;
          }
        }
        return jsonResponse(
          { error: 'Срок действия 6-значного кода истёк. Сгенерируйте новый QR-код.', status: 'expired' },
          410
        );
      }

      if (doc.status !== 'awaiting_code' || !doc.qrCodeHash) {
        return jsonResponse({ error: 'Сессия не ожидает ввода 6-значного кода' }, 409);
      }

      const prevAttempts = Number(doc.qrCodeAttempts || 0);
      if (prevAttempts >= QR_CODE_MAX_ATTEMPTS) {
        return jsonResponse(
          {
            error: 'Превышено количество попыток ввода 6-значного кода. Сгенерируйте новый QR-код.',
            status: 'cancelled',
            attemptsLeft: 0,
          },
          429
        );
      }

      const submittedCodeHash = await sha256Hex(`${sessionId}:${cleanCode}`);
      if (!constantTimeEqual(submittedCodeHash, String(doc.qrCodeHash))) {
        const nextAttempts = prevAttempts + 1;
        const attemptsLeft = Math.max(0, QR_CODE_MAX_ATTEMPTS - nextAttempts);
        const exhausted = attemptsLeft === 0;

        if (ctx.mode === 'admin') {
          await ctx.db.setDoc(
            `qr_link_sessions/${sessionId}`,
            exhausted
              ? {
                  status: 'cancelled',
                  cancelledAtMs: nowMs,
                  qrCodeAttempts: nextAttempts,
                  qrNonceHash: '',
                  qrCodeHash: '',
                  updatedAt: SERVER_TIMESTAMP_SENTINEL,
                }
              : {
                  qrCodeAttempts: nextAttempts,
                  updatedAt: SERVER_TIMESTAMP_SENTINEL,
                },
            exhausted
              ? ['status', 'cancelledAtMs', 'qrCodeAttempts', 'qrNonceHash', 'qrCodeHash', 'updatedAt']
              : ['qrCodeAttempts', 'updatedAt'],
            meta.updateTime ? { updateTime: meta.updateTime } : undefined
          );
        } else {
          const cur = ctx.store.get(sessionId);
          if (cur) {
            cur.qrCodeAttempts = nextAttempts;
            if (exhausted) {
              cur.status = 'cancelled';
              cur.cancelledAtMs = nowMs;
              cur.qrNonceHash = '';
              cur.qrCodeHash = '';
              cur.sessionProfile = undefined;
            }
          }
        }

        return jsonResponse(
          {
            error: exhausted
              ? 'Превышено 5 попыток ввода 6-кода. Привязка отменена для защиты аккаунта.'
              : `Неверный 6-значный код! Осталось попыток: ${attemptsLeft}`,
            status: exhausted ? 'cancelled' : 'awaiting_code',
            attemptsLeft,
          },
          exhausted ? 429 : 401
        );
      }

      return issueApprovedQrSessionResponse({
        ctx,
        sessionId,
        doc,
        updateTime: meta.updateTime,
        nowMs,
        mintToken,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/qr/inspect (Authenticated Mobile validates & previews scanned QR)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/qr/inspect') {
      const ctx = await resolveQrBackendContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация на мобильном устройстве' }, 401);
      }

      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verifiedMobile = await verifier(bearerToken, ctx.projectId);
      if (!verifiedMobile?.uid) {
        return jsonResponse({ error: 'Недействительный токен мобильного аккаунта' }, 401);
      }

      const tokenStr = extractQrTokenFromInput(body.qrPayload);
      if (!tokenStr) {
        return jsonResponse({ error: 'QR-код не относится к Mender или повреждён' }, 400);
      }

      const tokenData = await verifyQrLinkToken(tokenStr, ctx.hmacSecret);
      if (!tokenData) {
        return jsonResponse(
          { error: 'Недействительный или подделанный QR-код (подпись не прошла проверку)' },
          403
        );
      }

      const nowMs = Date.now();
      if (nowMs > tokenData.exp + QR_LINK_ALLOWED_CLOCK_SKEW_MS) {
        return jsonResponse(
          { error: 'Срок действия QR-кода истёк. Нажмите «Сгенерировать новый» на компьютере.' },
          410
        );
      }

      const meta =
        ctx.mode === 'admin'
          ? await readDocWithMeta(ctx.db, `qr_link_sessions/${tokenData.sid}`)
          : ctx.store.has(tokenData.sid)
          ? { data: ctx.store.get(tokenData.sid)! as Record<string, any>, updateTime: undefined }
          : null;
      if (!meta) {
        return jsonResponse({ error: 'Запрос привязки не найден или уже удалён' }, 404);
      }

      const doc = meta.data;
      if (doc.status === 'consumed' || doc.status === 'approved' || doc.status === 'awaiting_code') {
        return jsonResponse({ error: 'Этот QR-код уже был использован (защита от повтора)' }, 409);
      }
      if (doc.status === 'cancelled') {
        return jsonResponse({ error: 'Запрос привязки был отменён' }, 410);
      }

      const nonceHash = await sha256Hex(tokenData.nonce);
      if (!doc.qrNonceHash || !constantTimeEqual(nonceHash, String(doc.qrNonceHash))) {
        return jsonResponse({ error: 'Одноразовый токен QR-кода недействителен' }, 403);
      }

      const docExpiresAt = Number(doc.expiresAtMs || 0);
      if (doc.status === 'expired' || nowMs > docExpiresAt) {
        if (doc.status === 'pending' || doc.status === 'scanned') {
          if (ctx.mode === 'admin') {
            await ctx.db
              .setDoc(
                `qr_link_sessions/${tokenData.sid}`,
                { status: 'expired', updatedAt: SERVER_TIMESTAMP_SENTINEL },
                ['status', 'updatedAt'],
                meta.updateTime ? { updateTime: meta.updateTime } : undefined
              )
              .catch(() => {});
          } else {
            const cur = ctx.store.get(tokenData.sid);
            if (cur) cur.status = 'expired';
          }
        }
        return jsonResponse({ error: 'Срок действия QR-кода истёк' }, 410);
      }

      if (doc.status === 'scanned' && doc.scannedByUid && doc.scannedByUid !== verifiedMobile.uid) {
        return jsonResponse({ error: 'Этот QR-код уже подтверждается на другом устройстве' }, 409);
      }

      if (doc.status === 'pending') {
        if (ctx.mode === 'admin') {
          await ctx.db.setDoc(
            `qr_link_sessions/${tokenData.sid}`,
            {
              status: 'scanned',
              scannedByUid: verifiedMobile.uid,
              scannedAtMs: nowMs,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
            ['status', 'scannedByUid', 'scannedAtMs', 'updatedAt'],
            meta.updateTime ? { updateTime: meta.updateTime } : undefined
          );
        } else {
          const cur = ctx.store.get(tokenData.sid);
          if (cur) {
            cur.status = 'scanned';
            cur.scannedByUid = verifiedMobile.uid;
            cur.scannedAtMs = nowMs;
          }
        }
      }

      return jsonResponse({
        ok: true,
        sessionId: tokenData.sid,
        deviceName: String(doc.deviceName || 'Mender Desktop'),
        expiresAt: docExpiresAt,
        createdAtMs: Number(doc.createdAtMs || nowMs),
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/qr/confirm (Authenticated Mobile approves linking)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/qr/confirm') {
      const ctx = await resolveQrBackendContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация на мобильном устройстве' }, 401);
      }

      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verifiedMobile = await verifier(bearerToken, ctx.projectId);
      if (!verifiedMobile?.uid) {
        return jsonResponse({ error: 'Недействительный токен мобильного аккаунта' }, 401);
      }

      const tokenStr = extractQrTokenFromInput(body.qrPayload);
      if (!tokenStr) {
        return jsonResponse({ error: 'Некорректный QR-токен' }, 400);
      }

      const tokenData = await verifyQrLinkToken(tokenStr, ctx.hmacSecret);
      if (!tokenData) {
        return jsonResponse({ error: 'Подпись QR-кода не прошла проверку безопасности' }, 403);
      }

      const nowMs = Date.now();
      if (nowMs > tokenData.exp + QR_LINK_ALLOWED_CLOCK_SKEW_MS) {
        return jsonResponse({ error: 'Срок действия QR-кода истёк' }, 410);
      }

      const meta =
        ctx.mode === 'admin'
          ? await readDocWithMeta(ctx.db, `qr_link_sessions/${tokenData.sid}`)
          : ctx.store.has(tokenData.sid)
          ? { data: ctx.store.get(tokenData.sid)! as Record<string, any>, updateTime: undefined }
          : null;
      if (!meta) {
        return jsonResponse({ error: 'QR-сессия не найдена' }, 404);
      }

      const doc = meta.data;
      if (doc.status === 'approved' || doc.status === 'consumed' || doc.status === 'awaiting_code') {
        return jsonResponse({ error: 'Этот QR-код уже использован' }, 409);
      }
      if (doc.status === 'cancelled') {
        return jsonResponse({ error: 'Запрос привязки отменён' }, 410);
      }

      const nonceHash = await sha256Hex(tokenData.nonce);
      if (!doc.qrNonceHash || !constantTimeEqual(nonceHash, String(doc.qrNonceHash))) {
        return jsonResponse({ error: 'Одноразовый QR-токен отклонён сервером' }, 403);
      }

      const docExpiresAt = Number(doc.expiresAtMs || 0);
      if (doc.status === 'expired' || nowMs > docExpiresAt) {
        return jsonResponse({ error: 'Срок действия QR-кода истёк' }, 410);
      }
      if (doc.status === 'scanned' && doc.scannedByUid && doc.scannedByUid !== verifiedMobile.uid) {
        return jsonResponse({ error: 'Нельзя подтвердить чужую сессию сканирования' }, 403);
      }

      const deviceName = String(doc.deviceName || 'Mender Desktop');

      if (ctx.mode === 'admin') {
        const [mobilePub, mobilePriv] = await Promise.all([
          ctx.db.getDoc(`users/${verifiedMobile.uid}`),
          ctx.db.getDoc(`users_private/${verifiedMobile.uid}`),
        ]);
        if (!mobilePub) {
          return jsonResponse(
            { error: 'Завершите настройку профиля на телефоне перед привязкой ПК' },
            400
          );
        }

        const require6DigitCode = Boolean(mobilePriv?.qr6CodeEnabled || body.require6DigitCode === true);
        if (require6DigitCode) {
          const verificationCode = generate6DigitQrCode();
          const qrCodeHash = await sha256Hex(`${tokenData.sid}:${verificationCode}`);
          const codeExpiresAtMs = Math.max(docExpiresAt, nowMs + QR_CODE_MIN_WINDOW_MS);

          await ctx.db.setDoc(
            `qr_link_sessions/${tokenData.sid}`,
            {
              status: 'awaiting_code',
              scannedByUid: verifiedMobile.uid,
              approvedUid: verifiedMobile.uid,
              approvedAtMs: nowMs,
              expiresAtMs: codeExpiresAtMs,
              qrNonceHash: '',
              qrCodeHash,
              qrCodeAttempts: 0,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
            [
              'status',
              'scannedByUid',
              'approvedUid',
              'approvedAtMs',
              'expiresAtMs',
              'qrNonceHash',
              'qrCodeHash',
              'qrCodeAttempts',
              'updatedAt',
            ],
            meta.updateTime ? { updateTime: meta.updateTime } : undefined
          );

          const secMsgId = await ensureAndSendSecurityBotMessage(
            ctx.db,
            verifiedMobile.uid,
            `🔐 Запрошен вход по QR-коду с подтверждением 6-кодом\n• Устройство: ${deviceName}\n• Одноразовый 6-код: ${verificationCode}`,
            `🔑 Одноразовый 6-код для ${deviceName}: ${verificationCode}`,
            'msg_qr'
          );

          return jsonResponse({
            ok: true,
            status: 'awaiting_code',
            requires6DigitCode: true,
            verificationCode,
            codeExpiresAt: codeExpiresAtMs,
            securityMessageId: secMsgId,
            authMode: 'firebase_custom_token',
            sessionId: tokenData.sid,
            deviceName,
          });
        }

        await ctx.db.setDoc(
          `qr_link_sessions/${tokenData.sid}`,
          {
            status: 'approved',
            scannedByUid: verifiedMobile.uid,
            approvedUid: verifiedMobile.uid,
            approvedAtMs: nowMs,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['status', 'scannedByUid', 'approvedUid', 'approvedAtMs', 'updatedAt'],
          meta.updateTime ? { updateTime: meta.updateTime } : undefined
        );

        // Best-effort notification to user's Mender Security chat (auto-creates chat if missing)
        const secMsgId = await ensureAndSendSecurityBotMessage(
          ctx.db,
          verifiedMobile.uid,
          `📱 Подтверждена привязка устройства по QR-коду\n• Устройство: ${deviceName}`,
          `📱 Привязано устройство: ${deviceName}`,
          'msg_qr'
        );

        return jsonResponse({
          ok: true,
          status: 'approved',
          requires6DigitCode: false,
          securityMessageId: secMsgId,
          authMode: 'firebase_custom_token',
          sessionId: tokenData.sid,
          deviceName,
        });
      }

      const relayRec = ctx.store.get(tokenData.sid);
      if (!relayRec) {
        return jsonResponse({ error: 'QR-сессия не найдена' }, 404);
      }

      const sanitizedProfile = sanitizeRelayProfile(body.sessionProfile, verifiedMobile.uid);
      const require6DigitCode = Boolean(sanitizedProfile.qr6CodeEnabled || body.require6DigitCode === true);
      sanitizedProfile.qr6CodeEnabled = require6DigitCode;

      if (require6DigitCode) {
        const verificationCode = generate6DigitQrCode();
        const qrCodeHash = await sha256Hex(`${tokenData.sid}:${verificationCode}`);
        const codeExpiresAtMs = Math.max(docExpiresAt, nowMs + QR_CODE_MIN_WINDOW_MS);

        relayRec.status = 'awaiting_code';
        relayRec.scannedByUid = verifiedMobile.uid;
        relayRec.approvedUid = verifiedMobile.uid;
        relayRec.approvedAtMs = nowMs;
        relayRec.expiresAtMs = codeExpiresAtMs;
        relayRec.qrNonceHash = '';
        relayRec.qrCodeHash = qrCodeHash;
        relayRec.qrCodeAttempts = 0;
        relayRec.sessionProfile = sanitizedProfile;

        return jsonResponse({
          ok: true,
          status: 'awaiting_code',
          requires6DigitCode: true,
          verificationCode,
          codeExpiresAt: codeExpiresAtMs,
          authMode: 'session_relay',
          sessionId: tokenData.sid,
          deviceName,
        });
      }

      relayRec.status = 'approved';
      relayRec.scannedByUid = verifiedMobile.uid;
      relayRec.approvedUid = verifiedMobile.uid;
      relayRec.approvedAtMs = nowMs;
      relayRec.sessionProfile = sanitizedProfile;

      return jsonResponse({
        ok: true,
        status: 'approved',
        requires6DigitCode: false,
        authMode: 'session_relay',
        sessionId: tokenData.sid,
        deviceName,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/qr/cancel (Desktop OR Authenticated Mobile cancels linking)
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/qr/cancel') {
      const ctx = await resolveQrBackendContext(env, deps);
      const desktopSecret = String(body.desktopSecret || '').trim();
      const bodySessionId = String(body.sessionId || '').trim();
      const tokenStr = extractQrTokenFromInput(body.qrPayload);

      let targetSessionId = '';
      let isAuthorizedDesktop = false;
      let verifiedMobileUid = '';

      if (desktopSecret && /^[a-zA-Z0-9_-]{8,128}$/.test(bodySessionId)) {
        targetSessionId = bodySessionId;
        isAuthorizedDesktop = true;
      } else if (tokenStr) {
        const authHeader = request.headers.get('Authorization') || '';
        const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
        if (!bearerToken) {
          return jsonResponse({ error: 'Требуется авторизация для отмены QR-сессии' }, 401);
        }
        const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
        const verifiedMobile = await verifier(bearerToken, ctx.projectId);
        if (!verifiedMobile?.uid) {
          return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
        }
        const tokenData = await verifyQrLinkToken(tokenStr, ctx.hmacSecret);
        if (!tokenData) {
          return jsonResponse({ error: 'Недействительный QR-токен' }, 403);
        }
        targetSessionId = tokenData.sid;
        verifiedMobileUid = verifiedMobile.uid;
      } else {
        return jsonResponse({ error: 'Не указаны данные QR-сессии для отмены' }, 400);
      }

      const meta =
        ctx.mode === 'admin'
          ? await readDocWithMeta(ctx.db, `qr_link_sessions/${targetSessionId}`)
          : ctx.store.has(targetSessionId)
          ? { data: ctx.store.get(targetSessionId)! as Record<string, any>, updateTime: undefined }
          : null;
      if (!meta) {
        return jsonResponse({ ok: true, status: 'cancelled' });
      }
      const doc = meta.data;
      if (doc.status === 'consumed') {
        return jsonResponse({ error: 'Вход уже выполнен, отмена невозможна' }, 409);
      }
      if (doc.status === 'cancelled') {
        return jsonResponse({ ok: true, status: 'cancelled' });
      }

      if (isAuthorizedDesktop) {
        const providedHash = await sha256Hex(desktopSecret);
        if (!doc.desktopSecretHash || !constantTimeEqual(providedHash, String(doc.desktopSecretHash))) {
          return jsonResponse({ error: 'Отказано в доступе к отмене QR-сессии' }, 403);
        }
      } else {
        const tokenData = await verifyQrLinkToken(tokenStr!, ctx.hmacSecret);
        if (!tokenData) {
          return jsonResponse({ error: 'Недействительный QR-токен' }, 403);
        }
        const nonceHash = await sha256Hex(tokenData.nonce);
        if (!doc.qrNonceHash || !constantTimeEqual(nonceHash, String(doc.qrNonceHash))) {
          return jsonResponse({ error: 'Недействительный одноразовый QR-токен' }, 403);
        }
        if (doc.scannedByUid && doc.scannedByUid !== verifiedMobileUid) {
          return jsonResponse({ error: 'Нельзя отменить чужую QR-сессию' }, 403);
        }
      }

      if (ctx.mode === 'admin') {
        await ctx.db.setDoc(
          `qr_link_sessions/${targetSessionId}`,
          {
            status: 'cancelled',
            cancelledAtMs: Date.now(),
            qrNonceHash: '',
            qrCodeHash: '',
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['status', 'cancelledAtMs', 'qrNonceHash', 'qrCodeHash', 'updatedAt'],
          meta.updateTime ? { updateTime: meta.updateTime } : undefined
        );
      } else {
        const cur = ctx.store.get(targetSessionId);
        if (cur) {
          cur.status = 'cancelled';
          cur.cancelledAtMs = Date.now();
          cur.qrNonceHash = '';
          cur.qrCodeHash = '';
          cur.sessionProfile = undefined;
        }
      }

      return jsonResponse({ ok: true, status: 'cancelled' });
    }

    // -----------------------------------------------------------------------
    // POST /api/chats/leave (Ordinary exit without transferring ownership)
    // -----------------------------------------------------------------------
    if (pathname === '/api/chats/leave') {
      const { db, projectId } = await getAdminContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const chatId = String(body.chatId || '').trim();
      if (!chatId || !/^[a-zA-Z0-9_-]{1,128}$/.test(chatId)) {
        return jsonResponse({ error: 'Некорректный идентификатор чата' }, 400);
      }

      const chatMeta = await readDocWithMeta(db, `chats/${chatId}`);
      if (!chatMeta) {
        return jsonResponse({ error: 'Чат не найден' }, 404);
      }
      const chat = chatMeta.data;
      if (chat.type !== 'group' && chat.type !== 'channel') {
        return jsonResponse({ error: 'Обычный выход доступен только для групп и каналов' }, 400);
      }

      const uid = verified.uid;
      const nowMs = Date.now();
      const memberDoc = await db.getDoc(`chats/${chatId}/members/${uid}`);
      const isCurrentOwner = String(chat.ownerId || '') === uid;

      if (memberDoc) {
        await db.deleteDoc(`chats/${chatId}/members/${uid}`);
        const nextCount = Math.max(1, Number(chat.membersCount || 1) - 1);
        const updateFields = ['membersCount', 'updatedAt'];
        const patch: Record<string, unknown> = {
          membersCount: nextCount,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        };
        if (isCurrentOwner && chat.activeTransferId) {
          patch.activeTransferId = '';
          updateFields.push('activeTransferId');
        }
        await db.setDoc(`chats/${chatId}`, patch, updateFields).catch(() => {});
      }

      if (isCurrentOwner) {
        if (chat.activeTransferId) {
          const activeMeta = await readDocWithMeta(db, `ownership_transfers/${String(chat.activeTransferId)}`);
          if (activeMeta && activeMeta.data.status === 'pending') {
            await db
              .setDoc(
                `ownership_transfers/${String(chat.activeTransferId)}`,
                {
                  status: 'cancelled',
                  resolvedAtMs: nowMs,
                  updatedAt: SERVER_TIMESTAMP_SENTINEL,
                },
                ['status', 'resolvedAtMs', 'updatedAt'],
                activeMeta.updateTime ? { updateTime: activeMeta.updateTime } : undefined
              )
              .catch(() => {});
          }
        }

        // Preserve ownerId untouched; mark membership as hidden/left so owner doesn't auto-rejoin in chat list
        const existingMem = await db.getDoc(`users/${uid}/memberships/${chatId}`);
        await db.setDoc(
          `users/${uid}/memberships/${chatId}`,
          {
            userId: uid,
            chatId,
            role: 'owner',
            isPinned: false,
            isMuted: Boolean(existingMem?.isMuted),
            isArchived: false,
            isHidden: true,
            hasLeft: true,
            clearedAtMs: nowMs,
            joinedAt: existingMem?.joinedAt || SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          existingMem
            ? ['isPinned', 'isArchived', 'isHidden', 'hasLeft', 'clearedAtMs', 'updatedAt']
            : undefined
        );
      } else {
        await db.deleteDoc(`users/${uid}/memberships/${chatId}`);
      }

      return jsonResponse({
        ok: true,
        chatId,
        ownershipPreserved: isCurrentOwner,
        ownerId: chat.ownerId,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/chats/ownership-transfer/initiate
    // -----------------------------------------------------------------------
    if (pathname === '/api/chats/ownership-transfer/initiate') {
      const { db, projectId } = await getAdminContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const rl = checkRateLimit(`tr_init:${verified.uid}:${clientIp}`, 20, 60_000);
      if (!rl.allowed) {
        return jsonResponse(
          { error: 'Слишком много попыток передачи прав. Подождите немного.', code: 'RATE_LIMIT_EXCEEDED' },
          429,
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }

      const chatId = String(body.chatId || '').trim();
      const targetAdminUid = String(body.targetAdminUid || '').trim();
      if (!chatId || !/^[a-zA-Z0-9_-]{1,128}$/.test(chatId)) {
        return jsonResponse({ error: 'Некорректный идентификатор чата' }, 400);
      }
      if (!targetAdminUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetAdminUid)) {
        return jsonResponse({ error: 'Выберите администратора для передачи прав' }, 400);
      }
      if (targetAdminUid === verified.uid) {
        return jsonResponse({ error: 'Нельзя передать права владельца самому себе' }, 400);
      }

      let chatMeta = await readDocWithMeta(db, `chats/${chatId}`);
      if (!chatMeta) {
        return jsonResponse({ error: 'Канал или группа не найдены' }, 404);
      }
      let chat = chatMeta.data;
      if (chat.type !== 'group' && chat.type !== 'channel') {
        return jsonResponse({ error: 'Передача прав доступна только для каналов и групп' }, 400);
      }
      if (String(chat.ownerId || '') !== verified.uid) {
        return jsonResponse({ error: 'Только текущий владелец может передать права' }, 403);
      }

      const targetMember = await db.getDoc(`chats/${chatId}/members/${targetAdminUid}`);
      if (!targetMember || String(targetMember.role || '') !== 'admin') {
        return jsonResponse(
          { error: 'Выбранный пользователь должен быть действующим администратором этого чата' },
          403
        );
      }

      const nowMs = Date.now();
      const currentActiveId = String(chat.activeTransferId || '').trim();
      if (currentActiveId) {
        const curMeta = await readDocWithMeta(db, `ownership_transfers/${currentActiveId}`);
        if (curMeta && curMeta.data.status === 'pending') {
          if (Number(curMeta.data.expiresAtMs || 0) > nowMs) {
            return jsonResponse(
              {
                error: 'Уже отправлено активное предложение передачи прав. Дождитесь ответа или отмените его.',
                code: 'TRANSFER_ALREADY_PENDING',
                activeTransferId: currentActiveId,
              },
              409
            );
          }
          await expireTransferIfOverdue({
            db,
            transferId: currentActiveId,
            transferMeta: curMeta,
            chatMeta,
            nowMs,
          });
          chatMeta = (await readDocWithMeta(db, `chats/${chatId}`))!;
          chat = chatMeta.data;
        }
      }

      const rawTransfers = await db.runStructuredQuery('ownership_transfers', 'chatId', 'EQUAL', chatId, 50);
      const declinedSet = new Set<string>();
      for (const t of rawTransfers) {
        if ((t.status === 'declined' || t.status === 'expired') && t.targetAdminUid) {
          declinedSet.add(String(t.targetAdminUid));
        }
      }
      const allowRetry = Boolean(body.allowRetry);
      if (allowRetry) {
        declinedSet.delete(targetAdminUid);
      }
      const declinedAdminIds = Array.from(declinedSet).slice(0, 50);

      const ownerDoc = await db.getDoc(`users/${verified.uid}`);
      const targetUserDoc = await db.getDoc(`users/${targetAdminUid}`);
      const fromOwnerName = String(ownerDoc?.displayName || 'Владелец').slice(0, 80);
      const targetAdminName = String(targetMember.displayName || targetUserDoc?.displayName || 'Администратор').slice(0, 80);

      const requestedTtl = Number(body.expiresInMs);
      const ttlMs =
        Number.isFinite(requestedTtl) && requestedTtl >= 1000
          ? Math.min(7 * 24 * 60 * 60 * 1000, Math.round(requestedTtl))
          : 15 * 60 * 1000;
      const expiresAtMs = nowMs + ttlMs;
      const transferId = `tr_${nowMs}_${Math.random().toString(36).slice(2, 8)}`;

      const transferDoc: Record<string, unknown> = {
        transferId,
        chatId,
        chatType: chat.type === 'channel' ? 'channel' : 'group',
        chatName: String(chat.name || 'Чат').slice(0, 100),
        fromOwnerId: verified.uid,
        fromOwnerName,
        targetAdminUid,
        targetAdminName,
        status: 'pending',
        declinedAdminIds,
        expiresAtMs,
        createdAt: SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };

      await db.setDoc(`ownership_transfers/${transferId}`, transferDoc, undefined, { exists: false });

      try {
        await db.setDoc(
          `chats/${chatId}`,
          {
            activeTransferId: transferId,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['activeTransferId', 'updatedAt'],
          chatMeta.updateTime ? { updateTime: chatMeta.updateTime } : undefined
        );
      } catch (err) {
        await db
          .setDoc(
            `ownership_transfers/${transferId}`,
            {
              status: 'superseded',
              resolvedAtMs: Date.now(),
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
            ['status', 'resolvedAtMs', 'updatedAt']
          )
          .catch(() => {});
        throw err;
      }

      const typeGenLabel = chat.type === 'channel' ? 'канала' : 'группы';
      const botPromptText = `Вам предлагают стать владельцем ${typeGenLabel} „${String(chat.name || '')}“. Принять права?`;

      await ensureAndSendChannelsBotMessage({
        db,
        recipientUid: targetAdminUid,
        content: botPromptText,
        lastPreviewText: botPromptText,
        msgPrefix: 'msg_tr_offer',
        transferId,
        transferChatId: chatId,
        transferChatName: String(chat.name || ''),
        transferChatType: chat.type === 'channel' ? 'channel' : 'group',
        transferFromOwnerId: verified.uid,
        transferTargetAdminUid: targetAdminUid,
        transferExpiresAtMs: expiresAtMs,
      });

      return jsonResponse(
        {
          ok: true,
          transfer: {
            ...transferDoc,
            createdAt: new Date(nowMs).toISOString(),
            updatedAt: new Date(nowMs).toISOString(),
          },
        },
        201
      );
    }

    // -----------------------------------------------------------------------
    // POST /api/chats/ownership-transfer/respond (Target admin accepts or declines)
    // -----------------------------------------------------------------------
    if (pathname === '/api/chats/ownership-transfer/respond') {
      const { db, projectId } = await getAdminContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const rl = checkRateLimit(`tr_resp:${verified.uid}:${clientIp}`, 30, 60_000);
      if (!rl.allowed) {
        return jsonResponse(
          { error: 'Слишком много запросов. Подождите немного.', code: 'RATE_LIMIT_EXCEEDED' },
          429,
          { 'Retry-After': String(rl.retryAfterSec) }
        );
      }

      const transferId = String(body.transferId || '').trim();
      const decision = String(body.decision || body.action || '').trim();
      if (!transferId || !/^[a-zA-Z0-9_-]{1,128}$/.test(transferId)) {
        return jsonResponse({ error: 'Некорректный идентификатор предложения' }, 400);
      }
      if (decision !== 'accept' && decision !== 'decline') {
        return jsonResponse({ error: 'Укажите решение: accept или decline' }, 400);
      }

      const trMeta = await readDocWithMeta(db, `ownership_transfers/${transferId}`);
      if (!trMeta) {
        return jsonResponse({ error: 'Предложение о передаче прав не найдено' }, 404);
      }
      const tr = trMeta.data;
      if (String(tr.targetAdminUid || '') !== verified.uid) {
        return jsonResponse({ error: 'Это предложение адресовано другому администратору' }, 403);
      }
      if (tr.status !== 'pending') {
        return jsonResponse(
          { error: 'Это предложение уже было обработано или отменено', code: 'TRANSFER_ALREADY_RESOLVED' },
          409
        );
      }

      const chatId = String(tr.chatId || '');
      const chatMeta = await readDocWithMeta(db, `chats/${chatId}`);
      if (!chatMeta) {
        return jsonResponse({ error: 'Канал или группа больше не существуют' }, 404);
      }
      const chat = chatMeta.data;
      const nowMs = Date.now();

      if (
        String(chat.activeTransferId || '') !== transferId ||
        String(chat.ownerId || '') !== String(tr.fromOwnerId || '')
      ) {
        await db
          .setDoc(
            `ownership_transfers/${transferId}`,
            {
              status: 'superseded',
              resolvedAtMs: nowMs,
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
            ['status', 'resolvedAtMs', 'updatedAt'],
            trMeta.updateTime ? { updateTime: trMeta.updateTime } : undefined
          )
          .catch(() => {});
        return jsonResponse(
          { error: 'Предложение устарело: права уже переданы или заменено новым предложением', code: 'TRANSFER_STALE' },
          409
        );
      }

      if (Number(tr.expiresAtMs || 0) <= nowMs) {
        const expRes = await expireTransferIfOverdue({
          db,
          transferId,
          transferMeta: trMeta,
          chatMeta,
          nowMs,
        });
        return jsonResponse(
          {
            error: 'Срок подтверждения передачи прав истёк. Владельцу предложено выбрать следующего администратора.',
            code: 'TRANSFER_EXPIRED',
            transfer: expRes.transfer,
            remainingAdmins: expRes.remainingAdmins,
          },
          410
        );
      }

      const targetMember = await db.getDoc(`chats/${chatId}/members/${verified.uid}`);
      if (!targetMember || String(targetMember.role || '') !== 'admin') {
        return jsonResponse(
          { error: 'Ваши права администратора в этом чате были изменены — принятие невозможно' },
          403
        );
      }

      const typeGenLabel = tr.chatType === 'channel' ? 'канала' : 'группы';
      const typeAccLabel = tr.chatType === 'channel' ? 'канал' : 'группу';

      if (decision === 'decline') {
        const prevDeclined = Array.isArray(tr.declinedAdminIds) ? tr.declinedAdminIds.map(String) : [];
        const nextDeclined = prevDeclined.includes(verified.uid)
          ? prevDeclined
          : [...prevDeclined, verified.uid].slice(0, 50);

        await db.setDoc(
          `ownership_transfers/${transferId}`,
          {
            status: 'declined',
            declinedAdminIds: nextDeclined,
            resolvedAtMs: nowMs,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['status', 'declinedAdminIds', 'resolvedAtMs', 'updatedAt'],
          trMeta.updateTime ? { updateTime: trMeta.updateTime } : undefined
        );

        await db.setDoc(
          `chats/${chatId}`,
          {
            activeTransferId: '',
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['activeTransferId', 'updatedAt'],
          chatMeta.updateTime ? { updateTime: chatMeta.updateTime } : undefined
        );

        const remainingAdmins = await listEligibleAdminMembers(
          db,
          chatId,
          String(tr.fromOwnerId),
          new Set(nextDeclined)
        );

        const nextPrompt =
          remainingAdmins.length > 0
            ? `Вы можете предложить права следующему администратору (доступно: ${remainingAdmins.length}).`
            : 'Подходящих администраторов больше нет — вы остаётесь владельцем и можете повторить передачу позже.';

        await ensureAndSendChannelsBotMessage({
          db,
          recipientUid: String(tr.fromOwnerId),
          content: `${String(tr.targetAdminName || 'Администратор')} отказался(ась) от прав владельца ${typeGenLabel} „${String(chat.name || '')}“.\n${nextPrompt}`,
          lastPreviewText: `${String(tr.targetAdminName || 'Администратор')} отказался(ась) от прав`,
          msgPrefix: 'msg_tr_dec',
          transferId,
          transferChatId: chatId,
          transferChatName: String(chat.name || ''),
          transferChatType: tr.chatType === 'channel' ? 'channel' : 'group',
          transferFromOwnerId: String(tr.fromOwnerId),
          transferTargetAdminUid: verified.uid,
          transferExpiresAtMs: Number(tr.expiresAtMs || 0),
        });

        return jsonResponse({
          ok: true,
          status: 'declined',
          transfer: {
            ...tr,
            status: 'declined',
            declinedAdminIds: nextDeclined,
            resolvedAtMs: nowMs,
          },
          declinedAdminIds: nextDeclined,
          remainingAdmins,
        });
      }

      // Decision === 'accept' -> Atomic concurrency lock on transfer doc AND chat doc
      await db.setDoc(
        `ownership_transfers/${transferId}`,
        {
          status: 'accepted',
          resolvedAtMs: nowMs,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['status', 'resolvedAtMs', 'updatedAt'],
        trMeta.updateTime ? { updateTime: trMeta.updateTime } : undefined
      );

      const oldOwnerUid = String(tr.fromOwnerId);
      const oldOwnerMemberDoc = await db.getDoc(`chats/${chatId}/members/${oldOwnerUid}`);
      const nextMembersCount = Math.max(
        1,
        Number(chat.membersCount || 1) - (oldOwnerMemberDoc ? 1 : 0)
      );

      try {
        await db.setDoc(
          `chats/${chatId}`,
          {
            ownerId: verified.uid,
            activeTransferId: '',
            membersCount: nextMembersCount,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['ownerId', 'activeTransferId', 'membersCount', 'updatedAt'],
          chatMeta.updateTime ? { updateTime: chatMeta.updateTime } : undefined
        );
      } catch (err) {
        await db
          .setDoc(
            `ownership_transfers/${transferId}`,
            {
              status: 'superseded',
              resolvedAtMs: Date.now(),
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
            ['status', 'resolvedAtMs', 'updatedAt']
          )
          .catch(() => {});
        throw err;
      }

      // Promote new owner & remove previous owner membership (all messages, members, files & settings stay intact)
      await db.setDoc(
        `chats/${chatId}/members/${verified.uid}`,
        { role: 'owner' },
        ['role']
      );

      const newOwnerMem = await db.getDoc(`users/${verified.uid}/memberships/${chatId}`);
      await db.setDoc(
        `users/${verified.uid}/memberships/${chatId}`,
        {
          userId: verified.uid,
          chatId,
          role: 'owner',
          isPinned: Boolean(newOwnerMem?.isPinned),
          isMuted: Boolean(newOwnerMem?.isMuted),
          isArchived: Boolean(newOwnerMem?.isArchived),
          isHidden: false,
          hasLeft: false,
          joinedAt: newOwnerMem?.joinedAt || SERVER_TIMESTAMP_SENTINEL,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        newOwnerMem ? ['role', 'isHidden', 'hasLeft', 'updatedAt'] : undefined
      );

      await db.deleteDoc(`chats/${chatId}/members/${oldOwnerUid}`);
      await db.deleteDoc(`users/${oldOwnerUid}/memberships/${chatId}`);

      await Promise.all([
        ensureAndSendChannelsBotMessage({
          db,
          recipientUid: oldOwnerUid,
          content: `${String(tr.targetAdminName || 'Новый владелец')} принял(а) права владельца ${typeGenLabel} „${String(chat.name || '')}“. Вы покинули ${typeAccLabel}.`,
          lastPreviewText: `Права владельца „${String(chat.name || '')}“ переданы`,
          msgPrefix: 'msg_tr_acc_old',
          transferId,
          transferChatId: chatId,
          transferChatName: String(chat.name || ''),
          transferChatType: tr.chatType === 'channel' ? 'channel' : 'group',
          transferFromOwnerId: oldOwnerUid,
          transferTargetAdminUid: verified.uid,
        }),
        ensureAndSendChannelsBotMessage({
          db,
          recipientUid: verified.uid,
          content: `Вы стали владельцем ${typeGenLabel} „${String(chat.name || '')}“. Все сообщения, участники и настройки сохранены.`,
          lastPreviewText: `Вы стали владельцем „${String(chat.name || '')}“`,
          msgPrefix: 'msg_tr_acc_new',
          transferId,
          transferChatId: chatId,
          transferChatName: String(chat.name || ''),
          transferChatType: tr.chatType === 'channel' ? 'channel' : 'group',
          transferFromOwnerId: oldOwnerUid,
          transferTargetAdminUid: verified.uid,
        }),
      ]);

      return jsonResponse({
        ok: true,
        status: 'accepted',
        transfer: {
          ...tr,
          status: 'accepted',
          resolvedAtMs: nowMs,
        },
        chat: {
          ...chat,
          ownerId: verified.uid,
          activeTransferId: '',
          membersCount: nextMembersCount,
        },
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/chats/ownership-transfer/cancel
    // -----------------------------------------------------------------------
    if (pathname === '/api/chats/ownership-transfer/cancel') {
      const { db, projectId } = await getAdminContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const chatId = String(body.chatId || '').trim();
      const bodyTransferId = String(body.transferId || '').trim();
      if (!chatId || !/^[a-zA-Z0-9_-]{1,128}$/.test(chatId)) {
        return jsonResponse({ error: 'Некорректный идентификатор чата' }, 400);
      }

      const chatMeta = await readDocWithMeta(db, `chats/${chatId}`);
      if (!chatMeta) {
        return jsonResponse({ error: 'Чат не найден' }, 404);
      }
      if (String(chatMeta.data.ownerId || '') !== verified.uid) {
        return jsonResponse({ error: 'Только текущий владелец может отменить предложение' }, 403);
      }

      const targetTransferId = bodyTransferId || String(chatMeta.data.activeTransferId || '');
      if (targetTransferId) {
        const trMeta = await readDocWithMeta(db, `ownership_transfers/${targetTransferId}`);
        if (trMeta && trMeta.data.status === 'pending') {
          await db.setDoc(
            `ownership_transfers/${targetTransferId}`,
            {
              status: 'cancelled',
              resolvedAtMs: Date.now(),
              updatedAt: SERVER_TIMESTAMP_SENTINEL,
            },
            ['status', 'resolvedAtMs', 'updatedAt'],
            trMeta.updateTime ? { updateTime: trMeta.updateTime } : undefined
          );
        }
      }

      if (chatMeta.data.activeTransferId) {
        await db.setDoc(
          `chats/${chatId}`,
          {
            activeTransferId: '',
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['activeTransferId', 'updatedAt'],
          chatMeta.updateTime ? { updateTime: chatMeta.updateTime } : undefined
        );
      }

      return jsonResponse({ ok: true, status: 'cancelled' });
    }

    // -----------------------------------------------------------------------
    // POST /api/chats/ownership-transfer/expire
    // -----------------------------------------------------------------------
    if (pathname === '/api/chats/ownership-transfer/expire') {
      const { db, projectId } = await getAdminContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const transferId = String(body.transferId || '').trim();
      if (!transferId || !/^[a-zA-Z0-9_-]{1,128}$/.test(transferId)) {
        return jsonResponse({ error: 'Некорректный идентификатор предложения' }, 400);
      }

      const trMeta = await readDocWithMeta(db, `ownership_transfers/${transferId}`);
      if (!trMeta) {
        return jsonResponse({ error: 'Предложение не найдено' }, 404);
      }
      const tr = trMeta.data;
      if (tr.fromOwnerId !== verified.uid && tr.targetAdminUid !== verified.uid) {
        return jsonResponse({ error: 'Нет доступа к этому предложению' }, 403);
      }
      const chatMeta = await readDocWithMeta(db, `chats/${String(tr.chatId)}`);
      const res = await expireTransferIfOverdue({
        db,
        transferId,
        transferMeta: trMeta,
        chatMeta,
        nowMs: Date.now(),
      });
      return jsonResponse({
        ok: true,
        expired: res.expired,
        transfer: res.transfer,
        remainingAdmins: res.remainingAdmins,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/chats/invite/rotate (Create or regenerate invite link & QR)
    // -----------------------------------------------------------------------
    if (pathname === '/api/chats/invite/rotate') {
      const { db, projectId } = await getAdminContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const chatId = String(body.chatId || '').trim();
      if (!chatId || !/^[a-zA-Z0-9_-]{1,128}$/.test(chatId)) {
        return jsonResponse({ error: 'Некорректный идентификатор чата' }, 400);
      }

      const chatMeta = await readDocWithMeta(db, `chats/${chatId}`);
      if (!chatMeta) {
        return jsonResponse({ error: 'Канал или группа не найдены' }, 404);
      }
      const chat = chatMeta.data;
      if (chat.type !== 'group' && chat.type !== 'channel') {
        return jsonResponse({ error: 'Ссылки-приглашения доступны только для групп и каналов' }, 400);
      }
      const callerMember = await db.getDoc(`chats/${chatId}/members/${verified.uid}`);
      const isStaff =
        chat.ownerId === verified.uid ||
        callerMember?.role === 'owner' ||
        callerMember?.role === 'admin' ||
        callerMember?.role === 'moderator';
      if (!isStaff) {
        return jsonResponse({ error: 'Только владелец, администратор или модератор могут управлять ссылкой' }, 403);
      }

      const adminIds = await listChatStaffIds(db, chatId, String(chat.ownerId));

      const oldInviteCode = String(chat.inviteCode || '').trim();
      const shouldRotate = !oldInviteCode || body.forceNew !== false;
      if (oldInviteCode && shouldRotate) {
        await db
          .setDoc(
            `chat_invites/${oldInviteCode}`,
            { isActive: false, updatedAt: SERVER_TIMESTAMP_SENTINEL },
            ['isActive', 'updatedAt']
          )
          .catch(() => {});
      }

      const inviteCode = shouldRotate
        ? `inv_${Date.now().toString(36)}_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`
        : oldInviteCode;
      const nextJoinByRequest =
        typeof body.joinByRequest === 'boolean'
          ? body.joinByRequest
          : typeof chat.joinByRequest === 'boolean'
          ? chat.joinByRequest
          : chat.visibility === 'private';

      const inviteDoc: Record<string, unknown> = {
        inviteCode,
        chatId,
        chatType: chat.type === 'channel' ? 'channel' : 'group',
        name: String(chat.name || 'Чат').slice(0, 100),
        description: String(chat.description || '').slice(0, 500),
        avatarUrl: String(chat.avatarUrl || '').slice(0, 2000),
        visibility: chat.visibility === 'private' ? 'private' : 'public',
        joinByRequest: nextJoinByRequest,
        membersCount: Number(chat.membersCount || 1),
        ownerId: String(chat.ownerId),
        adminIds,
        createdBy: verified.uid,
        isActive: true,
        createdAt: SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };

      await db.setDoc(`chat_invites/${inviteCode}`, inviteDoc);
      await db.setDoc(
        `chats/${chatId}`,
        {
          inviteCode,
          joinByRequest: nextJoinByRequest,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['inviteCode', 'joinByRequest', 'updatedAt'],
        chatMeta.updateTime ? { updateTime: chatMeta.updateTime } : undefined
      );

      return jsonResponse({
        ok: true,
        inviteCode,
        joinByRequest: nextJoinByRequest,
        invite: {
          ...inviteDoc,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/chats/settings/update (Update group/channel visibility & joinByRequest)
    // -----------------------------------------------------------------------
    if (pathname === '/api/chats/settings/update') {
      const { db, projectId } = await getAdminContext(env, deps);
      const authHeader = request.headers.get('Authorization') || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const chatId = String(body.chatId || '').trim();
      if (!chatId || !/^[a-zA-Z0-9_-]{1,128}$/.test(chatId)) {
        return jsonResponse({ error: 'Некорректный идентификатор чата' }, 400);
      }

      const chatMeta = await readDocWithMeta(db, `chats/${chatId}`);
      if (!chatMeta) {
        return jsonResponse({ error: 'Канал или группа не найдены' }, 404);
      }
      const chat = chatMeta.data;
      if (chat.type !== 'group' && chat.type !== 'channel') {
        return jsonResponse({ error: 'Настройки доступа доступны только для групп и каналов' }, 400);
      }

      const callerMember = await db.getDoc(`chats/${chatId}/members/${verified.uid}`);
      const isStaff =
        chat.ownerId === verified.uid ||
        callerMember?.role === 'owner' ||
        callerMember?.role === 'admin' ||
        callerMember?.role === 'moderator';
      if (!isStaff) {
        return jsonResponse({ error: 'Только владелец, администратор или модератор могут менять настройки чата' }, 403);
      }

      const nextVisibility: 'public' | 'private' =
        body.visibility === 'public' || body.visibility === 'private'
          ? body.visibility
          : chat.visibility === 'private'
          ? 'private'
          : 'public';

      let nextJoinByRequest: boolean;
      if (typeof body.joinByRequest === 'boolean') {
        nextJoinByRequest = nextVisibility === 'public' ? false : body.joinByRequest;
      } else if (nextVisibility === 'public') {
        nextJoinByRequest = false;
      } else if (chat.visibility === 'public' && nextVisibility === 'private') {
        nextJoinByRequest = true;
      } else {
        nextJoinByRequest =
          typeof chat.joinByRequest === 'boolean' ? chat.joinByRequest : true;
      }

      const nextName =
        typeof body.name === 'string' && body.name.trim()
          ? body.name.trim().slice(0, 100)
          : String(chat.name || 'Чат').slice(0, 100);
      const nextDescription =
        typeof body.description === 'string'
          ? body.description.trim().slice(0, 500)
          : String(chat.description || '').slice(0, 500);
      const nextHideMembersList =
        typeof body.hideMembersList === 'boolean'
          ? chat.type === 'channel'
            ? true
            : body.hideMembersList
          : chat.type === 'channel'
          ? true
          : Boolean(chat.hideMembersList);

      const nextCallChatEnabled =
        typeof body.callChatEnabled === 'boolean'
          ? body.callChatEnabled
          : typeof chat.callChatEnabled === 'boolean'
          ? chat.callChatEnabled
          : true;

      const nextReactionsMode: 'all' | 'selected' | 'off' =
        body.reactionsMode === 'all' ||
        body.reactionsMode === 'selected' ||
        body.reactionsMode === 'off'
          ? body.reactionsMode
          : chat.reactionsMode === 'selected' || chat.reactionsMode === 'off'
          ? chat.reactionsMode
          : 'all';

      const rawAllowedReactions = Array.isArray(body.allowedReactions)
        ? body.allowedReactions
        : Array.isArray(chat.allowedReactions)
        ? chat.allowedReactions
        : ['❤️', '👍', '🔥', '😂', '😮', '😢', '🎉'];
      const nextAllowedReactions: string[] = Array.from(
        new Set(
          rawAllowedReactions
            .filter((x: unknown): x is string => typeof x === 'string')
            .map((x: string) => x.trim().slice(0, 16))
            .filter(Boolean)
        )
      ).slice(0, 16);

      const rawMaxReactions =
        body.maxReactionsPerMessage !== undefined
          ? Number(body.maxReactionsPerMessage)
          : Number(chat.maxReactionsPerMessage);
      const nextMaxReactionsPerMessage = Number.isFinite(rawMaxReactions)
        ? Math.max(1, Math.min(10, Math.round(rawMaxReactions)))
        : 5;

      const rawTags = Array.isArray(body.tags)
        ? body.tags
        : Array.isArray(chat.tags)
        ? chat.tags
        : [];
      const nextTags: string[] = Array.from(
        new Set(
          rawTags
            .filter((x: unknown): x is string => typeof x === 'string')
            .map((x: string) => x.replace(/^#+/, '').trim().slice(0, 24))
            .filter(Boolean)
        )
      ).slice(0, 10);

      const rawMemberTags =
        body.memberTags && typeof body.memberTags === 'object' && !Array.isArray(body.memberTags)
          ? (body.memberTags as Record<string, unknown>)
          : chat.memberTags && typeof chat.memberTags === 'object' && !Array.isArray(chat.memberTags)
          ? (chat.memberTags as Record<string, unknown>)
          : {};
      const nextMemberTags: Record<string, string> = {};
      for (const [uidKey, rawTagVal] of Object.entries(rawMemberTags)) {
        const cleanUid = String(uidKey || '').trim();
        if (!cleanUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) continue;
        if (typeof rawTagVal !== 'string') continue;
        const cleanTag = rawTagVal.trim().slice(0, 24);
        if (!cleanTag) continue;
        nextMemberTags[cleanUid] = cleanTag;
        if (Object.keys(nextMemberTags).length >= 50) break;
      }

      const inviteCode =
        String(chat.inviteCode || '').trim() ||
        `inv_${Date.now().toString(36)}_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;

      await db.setDoc(
        `chats/${chatId}`,
        {
          name: nextName,
          description: nextDescription,
          visibility: nextVisibility,
          joinByRequest: nextJoinByRequest,
          hideMembersList: nextHideMembersList,
          callChatEnabled: nextCallChatEnabled,
          reactionsMode: nextReactionsMode,
          allowedReactions: nextAllowedReactions,
          maxReactionsPerMessage: nextMaxReactionsPerMessage,
          tags: nextTags,
          memberTags: nextMemberTags,
          inviteCode,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        [
          'name',
          'description',
          'visibility',
          'joinByRequest',
          'hideMembersList',
          'callChatEnabled',
          'reactionsMode',
          'allowedReactions',
          'maxReactionsPerMessage',
          'tags',
          'memberTags',
          'inviteCode',
          'updatedAt',
        ],
        chatMeta.updateTime ? { updateTime: chatMeta.updateTime } : undefined
      );

      const adminIds = await listChatStaffIds(db, chatId, String(chat.ownerId));

      const existingInvite = await db.getDoc(`chat_invites/${inviteCode}`);
      const inviteDoc: Record<string, unknown> = {
        inviteCode,
        chatId,
        chatType: chat.type === 'channel' ? 'channel' : 'group',
        name: nextName,
        description: nextDescription,
        avatarUrl: String(chat.avatarUrl || '').slice(0, 2000),
        visibility: nextVisibility,
        joinByRequest: nextJoinByRequest,
        membersCount: Number(chat.membersCount || 1),
        ownerId: String(chat.ownerId),
        adminIds,
        createdBy: String(existingInvite?.createdBy || verified.uid),
        isActive: true,
        createdAt: existingInvite?.createdAt || SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };
      await db.setDoc(`chat_invites/${inviteCode}`, inviteDoc);

      return jsonResponse({
        ok: true,
        chat: {
          chatId,
          name: nextName,
          description: nextDescription,
          visibility: nextVisibility,
          joinByRequest: nextJoinByRequest,
          hideMembersList: nextHideMembersList,
          callChatEnabled: nextCallChatEnabled,
          reactionsMode: nextReactionsMode,
          allowedReactions: nextAllowedReactions,
          maxReactionsPerMessage: nextMaxReactionsPerMessage,
          tags: nextTags,
          memberTags: nextMemberTags,
          inviteCode,
        },
        invite: {
          ...inviteDoc,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/chats/join-requests/submit (Join directly OR submit request)
    // -----------------------------------------------------------------------
    if (pathname === '/api/chats/join-requests/submit') {
      const verified = await authenticateSyncUser(request, env, deps);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }

      const globalObj = globalThis as unknown as {
        __menderRelayDocs?: Map<string, { data: Record<string, any>; updatedAtMs: number }>;
      };
      if (!globalObj.__menderRelayDocs) {
        globalObj.__menderRelayDocs = new Map();
      }
      const relayDocs = globalObj.__menderRelayDocs;

      let db: Awaited<ReturnType<typeof getAdminContext>>['db'] | null = null;
      try {
        ({ db } = await getAdminContext(env, deps));
      } catch {
        db = null;
      }

      const chatIdParam = String(body.chatId || '').trim();
      const inviteCodeParam = String(body.inviteCode || '').trim();
      const messageText = String(body.message || '').trim().slice(0, 300);

      let inviteDoc: Record<string, any> | null = null;
      if (inviteCodeParam) {
        if (db) {
          inviteDoc = await db.getDoc(`chat_invites/${inviteCodeParam}`).catch(() => null);
        }
        if (!inviteDoc) {
          inviteDoc = relayDocs.get(`chat_invites/${inviteCodeParam}`)?.data || null;
        }
      }
      const targetChatId = String(inviteDoc?.chatId || chatIdParam || '').trim();
      if (!targetChatId || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetChatId)) {
        return jsonResponse({ error: 'Некорректная ссылка или идентификатор чата' }, 400);
      }

      const chatMeta = db ? await readDocWithMeta(db, `chats/${targetChatId}`).catch(() => null) : null;
      const relayChat = relayDocs.get(`chats/${targetChatId}`)?.data || null;
      const chat: Record<string, any> | null =
        chatMeta?.data ||
        relayChat ||
        (inviteDoc && inviteDoc.chatId === targetChatId
          ? {
              chatId: targetChatId,
              type: inviteDoc.chatType === 'channel' ? 'channel' : 'group',
              name: inviteDoc.name,
              ownerId: inviteDoc.ownerId,
              visibility: inviteDoc.visibility,
              joinByRequest: inviteDoc.joinByRequest,
              inviteCode: inviteDoc.inviteCode,
              membersCount: inviteDoc.membersCount || 1,
            }
          : null);

      if (!chat) {
        return jsonResponse(
          { error: !db ? 'SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED' : 'Канал или группа не найдены' },
          !db ? 503 : 404
        );
      }
      if (chat.type !== 'group' && chat.type !== 'channel') {
        return jsonResponse({ error: 'Недоступно для личных диалогов' }, 400);
      }
      if (chat.visibility === 'private') {
        if (!inviteDoc || inviteDoc.chatId !== targetChatId || inviteDoc.isActive !== true) {
          return jsonResponse({ error: 'Для закрытого чата нужна действующая ссылка-приглашение' }, 403);
        }
        if (chat.inviteCode && String(chat.inviteCode) !== String(inviteDoc.inviteCode)) {
          return jsonResponse({ error: 'Ссылка-приглашение устарела' }, 410);
        }
      } else if (inviteDoc && (inviteDoc.chatId !== targetChatId || inviteDoc.isActive === false)) {
        return jsonResponse({ error: 'Эта ссылка-приглашение недействительна или отозвана' }, 410);
      }

      const existingMem =
        (db ? await db.getDoc(`chats/${targetChatId}/members/${verified.uid}`).catch(() => null) : null) ||
        relayDocs.get(`chats/${targetChatId}/members/${verified.uid}`)?.data ||
        null;
      if (existingMem) {
        if (db) {
          await db
            .setDoc(
              `users/${verified.uid}/memberships/${targetChatId}`,
              {
                isHidden: false,
                hasLeft: false,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
              ['isHidden', 'hasLeft', 'updatedAt']
            )
            .catch(() => {});
        }
        const existingUserMem = relayDocs.get(`users/${verified.uid}/memberships/${targetChatId}`)?.data;
        if (existingUserMem) {
          relayDocs.set(`users/${verified.uid}/memberships/${targetChatId}`, {
            data: { ...existingUserMem, isHidden: false, hasLeft: false },
            updatedAtMs: Date.now(),
          });
        }
        return jsonResponse({ ok: true, mode: 'already_member', chatId: targetChatId });
      }

      const userPub = db ? await db.getDoc(`users/${verified.uid}`).catch(() => null) : null;
      const displayName =
        String(userPub?.displayName || body.displayName || 'Участник').trim().slice(0, 80) || 'Участник';
      const username =
        String(userPub?.username || body.username || 'user').trim().slice(0, 40) || 'user';
      const avatarUrl = String(userPub?.avatarUrl || body.avatarUrl || '').slice(0, 2000);

      const requiresApproval =
        typeof chat.joinByRequest === 'boolean'
          ? chat.joinByRequest
          : chat.visibility === 'private';

      const nowMs = Date.now();
      const nowSec = Math.floor(nowMs / 1000);

      if (!requiresApproval) {
        const nextCount = Number(chat.membersCount || 1) + 1;
        if (db) {
          await db.setDoc(`chats/${targetChatId}/members/${verified.uid}`, {
            chatId: targetChatId,
            userId: verified.uid,
            role: 'member',
            displayName,
            avatarUrl,
            joinedAt: SERVER_TIMESTAMP_SENTINEL,
          });
          await db.setDoc(`users/${verified.uid}/memberships/${targetChatId}`, {
            userId: verified.uid,
            chatId: targetChatId,
            role: 'member',
            isPinned: false,
            isMuted: false,
            isHidden: false,
            hasLeft: false,
            joinedAt: SERVER_TIMESTAMP_SENTINEL,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          });
          if (chatMeta) {
            await db.setDoc(
              `chats/${targetChatId}`,
              {
                membersCount: nextCount,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
              ['membersCount', 'updatedAt'],
              chatMeta.updateTime ? { updateTime: chatMeta.updateTime } : undefined
            );
          }
          if (chat.inviteCode) {
            await db
              .setDoc(
                `chat_invites/${String(chat.inviteCode)}`,
                { membersCount: nextCount, updatedAt: SERVER_TIMESTAMP_SENTINEL },
                ['membersCount', 'updatedAt']
              )
              .catch(() => {});
          }
        }
        relayDocs.set(`chats/${targetChatId}/members/${verified.uid}`, {
          data: {
            chatId: targetChatId,
            userId: verified.uid,
            role: 'member',
            displayName,
            avatarUrl,
            joinedAt: { seconds: nowSec },
          },
          updatedAtMs: nowMs,
        });
        relayDocs.set(`users/${verified.uid}/memberships/${targetChatId}`, {
          data: {
            userId: verified.uid,
            chatId: targetChatId,
            role: 'member',
            isPinned: false,
            isMuted: false,
            isHidden: false,
            hasLeft: false,
            joinedAt: { seconds: nowSec },
            updatedAt: { seconds: nowSec },
          },
          updatedAtMs: nowMs,
        });
        if (relayChat) {
          relayDocs.set(`chats/${targetChatId}`, {
            data: { ...relayChat, membersCount: nextCount, updatedAt: { seconds: nowSec } },
            updatedAtMs: nowMs,
          });
        }
        return jsonResponse({ ok: true, mode: 'joined', chatId: targetChatId }, 201);
      }

      const staffIds = db ? await listChatStaffIds(db, targetChatId, String(chat.ownerId)) : [String(chat.ownerId)];
      const inviteAdminIds = Array.isArray(inviteDoc?.adminIds) ? inviteDoc.adminIds : [];
      const adminIds = Array.from(
        new Set([...staffIds, ...inviteAdminIds.map(String)])
      ).slice(0, 50);
      const requestId = `${targetChatId}_${verified.uid}`;
      const existingReq =
        (db ? await db.getDoc(`chat_join_requests/${requestId}`).catch(() => null) : null) ||
        relayDocs.get(`chat_join_requests/${requestId}`)?.data ||
        null;
      if (existingReq && existingReq.status === 'pending') {
        return jsonResponse({
          ok: true,
          mode: 'requested',
          chatId: targetChatId,
          request: existingReq,
        });
      }

      const reqDoc: Record<string, unknown> = {
        requestId,
        chatId: targetChatId,
        chatType: chat.type === 'channel' ? 'channel' : 'group',
        chatName: String(chat.name || 'Чат').slice(0, 100),
        chatOwnerId: String(chat.ownerId),
        adminIds,
        userId: verified.uid,
        displayName,
        username,
        avatarUrl,
        inviteCode: String(inviteDoc?.inviteCode || chat.inviteCode || ''),
        message: messageText,
        status: 'pending',
        createdAt: existingReq?.createdAt || SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      };
      if (db) {
        await db.setDoc(`chat_join_requests/${requestId}`, reqDoc);
      }
      const relayReqDoc = {
        ...reqDoc,
        createdAt: existingReq?.createdAt || { seconds: nowSec },
        updatedAt: { seconds: nowSec },
      };
      relayDocs.set(`chat_join_requests/${requestId}`, {
        data: relayReqDoc,
        updatedAtMs: nowMs,
      });
      return jsonResponse({
        ok: true,
        mode: 'requested',
        chatId: targetChatId,
        request: {
          ...reqDoc,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      }, 201);
    }

    // -----------------------------------------------------------------------
    // POST /api/chats/join-requests/review (Admin approves or rejects request)
    // -----------------------------------------------------------------------
    if (pathname === '/api/chats/join-requests/review') {
      const verified = await authenticateSyncUser(request, env, deps);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }

      const requestId = String(body.requestId || '').trim();
      const decision = String(body.decision || body.action || '').trim();
      if (!requestId || !/^[a-zA-Z0-9_-]{3,260}$/.test(requestId)) {
        return jsonResponse({ error: 'Некорректный идентификатор заявки' }, 400);
      }
      if (decision !== 'approve' && decision !== 'reject') {
        return jsonResponse({ error: 'Укажите решение: approve или reject' }, 400);
      }

      const globalObj = globalThis as unknown as {
        __menderRelayDocs?: Map<string, { data: Record<string, any>; updatedAtMs: number }>;
      };
      if (!globalObj.__menderRelayDocs) {
        globalObj.__menderRelayDocs = new Map();
      }
      const relayDocs = globalObj.__menderRelayDocs;

      let db: Awaited<ReturnType<typeof getAdminContext>>['db'] | null = null;
      try {
        ({ db } = await getAdminContext(env, deps));
      } catch {
        db = null;
      }

      const reqMeta = db ? await readDocWithMeta(db, `chat_join_requests/${requestId}`).catch(() => null) : null;
      if (!reqMeta || !db) {
        const relayReq = relayDocs.get(`chat_join_requests/${requestId}`)?.data;
        if (relayReq) {
          const relayChat = relayDocs.get(`chats/${String(relayReq.chatId)}`)?.data;
          const relayMember = relayDocs.get(`chats/${String(relayReq.chatId)}/members/${verified.uid}`)?.data;
          const isRelayStaff =
            relayReq.chatOwnerId === verified.uid ||
            relayChat?.ownerId === verified.uid ||
            relayMember?.role === 'owner' ||
            relayMember?.role === 'admin' ||
            relayMember?.role === 'moderator' ||
            (Array.isArray(relayReq.adminIds) && relayReq.adminIds.includes(verified.uid));
          if (!isRelayStaff) {
            return jsonResponse({ error: 'Только владелец, администратор или модератор могут рассматривать заявки' }, 403);
          }
          const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
          const nowMs = Date.now();
          const nowSec = Math.floor(nowMs / 1000);
          relayDocs.set(`chat_join_requests/${requestId}`, {
            data: { ...relayReq, status: nextStatus, reviewedBy: verified.uid, updatedAt: { seconds: nowSec } },
            updatedAtMs: nowMs,
          });
          const chatId = String(relayReq.chatId);
          let nextMembersCount = Number(relayChat?.membersCount || body.membersCount || 1);
          if (decision === 'approve') {
            const applicantUid = String(relayReq.userId);
            const alreadyInRelay = Boolean(relayDocs.get(`chats/${chatId}/members/${applicantUid}`));
            relayDocs.set(`chats/${chatId}/members/${applicantUid}`, {
              data: {
                chatId,
                userId: applicantUid,
                role: 'member',
                displayName: String(relayReq.displayName || 'Участник').slice(0, 80),
                avatarUrl: String(relayReq.avatarUrl || '').slice(0, 2000),
                joinedAt: { seconds: nowSec },
              },
              updatedAtMs: nowMs,
            });
            relayDocs.set(`users/${applicantUid}/memberships/${chatId}`, {
              data: {
                userId: applicantUid,
                chatId,
                role: 'member',
                reviewedBy: verified.uid,
                isPinned: false,
                isMuted: false,
                isHidden: false,
                hasLeft: false,
                joinedAt: { seconds: nowSec },
                updatedAt: { seconds: nowSec },
              },
              updatedAtMs: nowMs,
            });
            if (!alreadyInRelay) {
              nextMembersCount += 1;
            }
            if (relayChat) {
              relayDocs.set(`chats/${chatId}`, {
                data: { ...relayChat, membersCount: nextMembersCount, updatedAt: { seconds: nowSec } },
                updatedAtMs: nowMs,
              });
            }
          }
          return jsonResponse({
            ok: true,
            status: nextStatus,
            requestId,
            chatId,
            membersCount: nextMembersCount,
          });
        }
        return jsonResponse({ error: !db ? 'SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED' : 'Заявка не найдена' }, !db ? 503 : 404);
      }
      const reqDoc = reqMeta.data;
      const chatId = String(reqDoc.chatId);
      const chatMeta = await readDocWithMeta(db, `chats/${chatId}`);
      if (!chatMeta) {
        return jsonResponse({ error: 'Чат не найден' }, 404);
      }
      const chat = chatMeta.data;
      const callerMember = await db.getDoc(`chats/${chatId}/members/${verified.uid}`);
      const isStaff =
        chat.ownerId === verified.uid ||
        callerMember?.role === 'owner' ||
        callerMember?.role === 'admin' ||
        callerMember?.role === 'moderator';
      if (!isStaff) {
        return jsonResponse({ error: 'Только владелец, администратор или модератор могут рассматривать заявки' }, 403);
      }
      if (reqDoc.status !== 'pending') {
        return jsonResponse({ error: 'Эта заявка уже рассмотрена', code: 'REQUEST_ALREADY_REVIEWED' }, 409);
      }

      const nextStatus = decision === 'approve' ? 'approved' : 'rejected';
      await db.setDoc(
        `chat_join_requests/${requestId}`,
        {
          status: nextStatus,
          reviewedBy: verified.uid,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['status', 'reviewedBy', 'updatedAt'],
        reqMeta.updateTime ? { updateTime: reqMeta.updateTime } : undefined
      );

      let nextMembersCount = Number(chat.membersCount || 1);
      if (decision === 'approve') {
        const applicantUid = String(reqDoc.userId);
        const existingMem = await db.getDoc(`chats/${chatId}/members/${applicantUid}`);
        await db.setDoc(`chats/${chatId}/members/${applicantUid}`, {
          chatId,
          userId: applicantUid,
          role: 'member',
          displayName: String(reqDoc.displayName || 'Участник').slice(0, 80),
          avatarUrl: String(reqDoc.avatarUrl || '').slice(0, 2000),
          joinedAt: SERVER_TIMESTAMP_SENTINEL,
        });
        await db.setDoc(`users/${applicantUid}/memberships/${chatId}`, {
          userId: applicantUid,
          chatId,
          role: 'member',
          isPinned: false,
          isMuted: false,
          isHidden: false,
          hasLeft: false,
          joinedAt: SERVER_TIMESTAMP_SENTINEL,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        });
        if (!existingMem) {
          nextMembersCount = Number(chat.membersCount || 1) + 1;
          await db.setDoc(
            `chats/${chatId}`,
            { membersCount: nextMembersCount, updatedAt: SERVER_TIMESTAMP_SENTINEL },
            ['membersCount', 'updatedAt']
          );
          if (chat.inviteCode) {
            await db
              .setDoc(
                `chat_invites/${String(chat.inviteCode)}`,
                { membersCount: nextMembersCount, updatedAt: SERVER_TIMESTAMP_SENTINEL },
                ['membersCount', 'updatedAt']
              )
              .catch(() => {});
          }
        }
      }

      const nowMs = Date.now();
      const nowSec = Math.floor(nowMs / 1000);
      relayDocs.set(`chat_join_requests/${requestId}`, {
        data: { ...reqDoc, status: nextStatus, reviewedBy: verified.uid, updatedAt: { seconds: nowSec } },
        updatedAtMs: nowMs,
      });
      if (decision === 'approve') {
        const applicantUid = String(reqDoc.userId);
        relayDocs.set(`chats/${chatId}/members/${applicantUid}`, {
          data: {
            chatId,
            userId: applicantUid,
            role: 'member',
            displayName: String(reqDoc.displayName || 'Участник').slice(0, 80),
            avatarUrl: String(reqDoc.avatarUrl || '').slice(0, 2000),
            joinedAt: { seconds: nowSec },
          },
          updatedAtMs: nowMs,
        });
        relayDocs.set(`users/${applicantUid}/memberships/${chatId}`, {
          data: {
            userId: applicantUid,
            chatId,
            role: 'member',
            reviewedBy: verified.uid,
            isPinned: false,
            isMuted: false,
            isHidden: false,
            hasLeft: false,
            joinedAt: { seconds: nowSec },
            updatedAt: { seconds: nowSec },
          },
          updatedAtMs: nowMs,
        });
      }

      return jsonResponse({
        ok: true,
        status: nextStatus,
        requestId,
        chatId,
        membersCount: nextMembersCount,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/relay/batch & POST /api/relay/read (Fast Mender server failover)
    // -----------------------------------------------------------------------
    if (pathname === '/api/relay/batch' || pathname === '/api/relay/read') {
      const verified = await authenticateSyncUser(request, env, deps);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }

      const globalObj = globalThis as unknown as {
        __menderRelayDocs?: Map<string, { data: Record<string, any>; updatedAtMs: number }>;
      };
      if (!globalObj.__menderRelayDocs) {
        globalObj.__menderRelayDocs = new Map();
      }
      const relayDocs = globalObj.__menderRelayDocs;

      const isAllowedRelayPath = (rawPath: string): boolean => {
        const clean = String(rawPath || '').replace(/^\/+|\/+$/g, '');
        return (
          /^chats\/[a-zA-Z0-9_-]{3,200}(\/(messages|members)\/[a-zA-Z0-9_-]{3,200})?$/.test(clean) ||
          /^chat_join_requests\/[a-zA-Z0-9_-]{3,260}$/.test(clean) ||
          /^users\/[a-zA-Z0-9_-]{3,200}\/(connections|memberships)\/[a-zA-Z0-9_-]{3,200}$/.test(clean) ||
          /^communities\/[a-zA-Z0-9_-]{3,200}(\/(members|join_requests|audit_logs)\/[a-zA-Z0-9_-]{3,200})?$/.test(
            clean
          ) ||
          /^communities\/[a-zA-Z0-9_-]{3,200}\/client_threads\/[a-zA-Z0-9_-]{3,200}(\/messages\/[a-zA-Z0-9_-]{3,200})?$/.test(
            clean
          ) ||
          /^friend_requests\/[a-zA-Z0-9_-]{3,200}$/.test(clean)
        );
      };

      const isAllowedRelayCollection = (rawCol: string): boolean => {
        const clean = String(rawCol || '').replace(/^\/+|\/+$/g, '');
        return (
          /^chats\/[a-zA-Z0-9_-]{3,200}\/(messages|members)$/.test(clean) ||
          clean === 'chat_join_requests' ||
          /^users\/[a-zA-Z0-9_-]{3,200}\/(connections|memberships)$/.test(clean) ||
          /^communities\/[a-zA-Z0-9_-]{3,200}\/(members|join_requests|audit_logs|client_threads)$/.test(clean) ||
          /^communities\/[a-zA-Z0-9_-]{3,200}\/client_threads\/[a-zA-Z0-9_-]{3,200}\/messages$/.test(
            clean
          )
        );
      };

      if (pathname === '/api/relay/batch') {
        const ops = Array.isArray(body.ops) ? body.ops.slice(0, 40) : [];
        const nowSec = Math.floor(Date.now() / 1000);
        const nowMs = Date.now();
        let applied = 0;
        const mirrorOps: Array<{ op: string; path: string; data: Record<string, any> }> = [];

        for (const item of ops) {
          if (!item || typeof item !== 'object') continue;
          const op = String(item.op || 'set');
          const cleanPath = String(item.path || '').replace(/^\/+|\/+$/g, '');
          if (!isAllowedRelayPath(cleanPath)) continue;

          if (op === 'delete') {
            const existingEntry = relayDocs.get(cleanPath)?.data;
            const itemData =
              item.data && typeof item.data === 'object' ? (item.data as Record<string, any>) : {};
            if (cleanPath.startsWith('users/')) {
              const parts = cleanPath.split('/');
              if (parts[1] !== verified.uid && parts[3] !== verified.uid) {
                continue;
              }
            } else if (cleanPath.includes('/messages/')) {
              const chatParts = cleanPath.split('/');
              const parentChat = relayDocs.get(`chats/${chatParts[1]}`)?.data;
              const callerMember = relayDocs.get(`chats/${chatParts[1]}/members/${verified.uid}`)?.data;
              const isSender =
                (existingEntry && String(existingEntry.senderId || '') === verified.uid) ||
                (!existingEntry && String(itemData.senderId || '') === verified.uid);
              const isChatAdminLocal =
                itemData.isAdminActor === true ||
                (parentChat && parentChat.ownerId === verified.uid) ||
                (callerMember && ['owner', 'admin', 'moderator'].includes(String(callerMember.role || '')));
              if (!isSender && !isChatAdminLocal) {
                continue;
              }
            } else if (cleanPath.startsWith('friend_requests/')) {
              if (
                existingEntry &&
                String(existingEntry.fromUid || '') !== verified.uid &&
                String(existingEntry.toUid || '') !== verified.uid
              ) {
                continue;
              }
            } else if (cleanPath.includes('/client_threads/')) {
              const parts = cleanPath.split('/');
              if (parts[3] !== verified.uid) {
                continue;
              }
            } else {
              continue;
            }
            relayDocs.delete(cleanPath);
            applied += 1;
            mirrorOps.push({ op: 'delete', path: cleanPath, data: {} });
            continue;
          }

          const rawData =
            item.data && typeof item.data === 'object' ? { ...(item.data as Record<string, any>) } : {};

          // Basic ownership/permission guard on write operations
          if (cleanPath.includes('/messages/')) {
            const interactionOnlyKeys = new Set([
              'likesCount',
              'reactionEmoji',
              'reactions',
              'deletedForUserIds',
              'status',
              'updatedAt',
            ]);
            const dataKeys = Object.keys(rawData);
            const isInteractionUpdate =
              op === 'update' &&
              dataKeys.length > 0 &&
              dataKeys.every(k => interactionOnlyKeys.has(k));
            if (!isInteractionUpdate) {
              const existingMsg = relayDocs.get(cleanPath)?.data;
              if (existingMsg?.senderId && String(existingMsg.senderId) !== verified.uid) {
                continue;
              }
              if (rawData.senderId && String(rawData.senderId) !== verified.uid) {
                continue;
              }
              if (!rawData.senderId) rawData.senderId = verified.uid;
            }
            if (rawData.reactions && typeof rawData.reactions === 'object') {
              let dbOpt: FirestoreRestClient | null = null;
              try {
                ({ db: dbOpt } = await getAdminContext(env, deps));
              } catch {
                dbOpt = null;
              }
              const mpStatus = await resolveUserMenderPlusStatus(
                createMenderPlusStorage(dbOpt),
                verified.uid
              );
              const userReactionCount = Object.values(rawData.reactions as Record<string, unknown>).filter(
                list => Array.isArray(list) && list.includes(verified.uid)
              ).length;
              if (userReactionCount > mpStatus.reactionLimit) {
                return jsonResponse(
                  {
                    error: mpStatus.isActive
                      ? `С Mender+ можно поставить до ${mpStatus.reactionLimit} разных реакций на сообщение`
                      : 'На бесплатном тарифе можно поставить только 1 реакцию на сообщение (с Mender+ — до 3)',
                    code: 'REACTION_LIMIT_EXCEEDED',
                  },
                  403
                );
              }
            }
          } else if (cleanPath.startsWith('users/')) {
            const parts = cleanPath.split('/');
            const isChatAdminReview = parts[2] === 'memberships' && rawData.reviewedBy === verified.uid;
            if (parts[1] !== verified.uid && parts[3] !== verified.uid && !isChatAdminReview) {
              continue;
            }
            delete rawData.menderPlusStatus;
            delete rawData.menderPlusExpiresAtMs;
            delete rawData.menderPlusTrialUsed;
            delete rawData.menderPlusSource;
            delete rawData.menderPlusTrialStartedAtMs;
            delete rawData.menderPlusCustomerId;
            delete rawData.menderPlusLastPaymentId;
          } else if (cleanPath.startsWith('friend_requests/')) {
            if (
              rawData.fromUid &&
              rawData.toUid &&
              String(rawData.fromUid) !== verified.uid &&
              String(rawData.toUid) !== verified.uid
            ) {
              continue;
            }
          } else if (cleanPath.startsWith('chat_join_requests/')) {
            const existingReq = relayDocs.get(cleanPath)?.data;
            const isApplicant =
              String(rawData.userId || existingReq?.userId || '') === verified.uid;
            const isAdminReviewer =
              String(rawData.reviewedBy || '') === verified.uid ||
              String(existingReq?.chatOwnerId || rawData.chatOwnerId || '') === verified.uid ||
              (Array.isArray(existingReq?.adminIds) && existingReq.adminIds.includes(verified.uid));
            if (!isApplicant && !isAdminReviewer) {
              continue;
            }
          }

          const materialized: Record<string, any> = {};
          const firestoreMirror: Record<string, any> = {};
          for (const [k, v] of Object.entries(rawData)) {
            if (v === '__SERVER_TIMESTAMP__') {
              materialized[k] = { seconds: nowSec };
              firestoreMirror[k] = SERVER_TIMESTAMP_SENTINEL;
            } else {
              materialized[k] = v;
              firestoreMirror[k] = v;
            }
          }

          const existing = relayDocs.get(cleanPath)?.data || {};
          const merged = op === 'update' ? { ...existing, ...materialized } : materialized;
          relayDocs.set(cleanPath, { data: merged, updatedAtMs: nowMs });
          applied += 1;
          mirrorOps.push({ op, path: cleanPath, data: firestoreMirror });

          if (relayDocs.size > 4000) {
            const oldestKey = relayDocs.keys().next().value;
            if (oldestKey) relayDocs.delete(oldestKey);
          }
        }

        // Non-blocking background mirror to Firestore REST Admin if configured
        if (mirrorOps.length > 0) {
          void getAdminContext(env, deps)
            .then(async ({ db }) => {
              for (const m of mirrorOps) {
                if (m.op === 'delete') {
                  await db.deleteDoc(m.path).catch(() => {});
                } else if (m.op === 'update') {
                  await db.setDoc(m.path, m.data, Object.keys(m.data)).catch(() => {});
                } else {
                  await db.setDoc(m.path, m.data).catch(() => {});
                }
              }
            })
            .catch(() => {});
        }

        return jsonResponse({ ok: true, applied, mode: 'mender_relay', ts: nowMs });
      }

      // POST /api/relay/read
      const colPath = String(body.collectionPath || '').replace(/^\/+|\/+$/g, '');
      if (!isAllowedRelayCollection(colPath)) {
        return jsonResponse({ error: 'Недопустимый путь коллекции' }, 400);
      }
      const maxDocs = Math.min(200, Math.max(1, Number(body.limit || 100)));
      const prefix = `${colPath}/`;
      const matched: Array<{ data: Record<string, any>; updatedAtMs: number }> = [];

      relayDocs.forEach((entry, docPath) => {
        if (docPath.startsWith(prefix) && !docPath.slice(prefix.length).includes('/')) {
          matched.push(entry);
        }
      });

      matched.sort((a, b) => {
        const tsA = Number(a.data?.createdAt?.seconds || a.data?.updatedAt?.seconds || 0) * 1000 || a.updatedAtMs;
        const tsB = Number(b.data?.createdAt?.seconds || b.data?.updatedAt?.seconds || 0) * 1000 || b.updatedAtMs;
        return tsA - tsB;
      });

      let docsOut = matched.slice(-maxDocs).map(m => m.data);

      // If memory cache has nothing yet, attempt a quick non-hanging Firestore REST warmup
      if (docsOut.length === 0) {
        try {
          const lastSlash = colPath.lastIndexOf('/');
          if (lastSlash > 0) {
            const parentDocPath = colPath.slice(0, lastSlash);
            const collectionId = colPath.slice(lastSlash + 1);
            const { db } = await Promise.race([
              getAdminContext(env, deps),
              new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500)),
            ]);
            const rows = await Promise.race([
              db.listSubcollectionDocs(parentDocPath, collectionId, maxDocs),
              new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 1500)),
            ]);
            if (Array.isArray(rows) && rows.length > 0) {
              docsOut = rows.map(r => r.data);
            }
          }
        } catch {
          // Return empty fast when Firestore is degraded
        }
      }

      return jsonResponse({ ok: true, docs: docsOut, mode: 'mender_relay' });
    }

    // -----------------------------------------------------------------------
    // POST /api/calls/end-beacon (Graceful keepalive call termination on unload/exit)
    // -----------------------------------------------------------------------
    if (pathname === '/api/calls/end-beacon') {
      const authHeader = request.headers.get('Authorization') || '';
      const headerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const bodyToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
      const bearerToken = headerToken || bodyToken;
      if (!bearerToken) {
        return jsonResponse({ error: 'Требуется авторизация' }, 401);
      }

      const { db, projectId } = await getAdminContext(env, deps);
      const verifier = deps?.verifyIdToken || verifyFirebaseIdToken;
      const verified = await verifier(bearerToken, projectId);
      if (!verified?.uid) {
        return jsonResponse({ error: 'Недействительный токен авторизации' }, 401);
      }

      const rawIds = [
        typeof body.callId === 'string' ? body.callId.trim() : '',
        ...(Array.isArray(body.extraCallIds)
          ? body.extraCallIds.map((id: unknown) => String(id || '').trim())
          : []),
      ].filter(id => /^[a-zA-Z0-9_-]{3,128}$/.test(id));
      const uniqueIds = Array.from(new Set(rawIds)).slice(0, 25);

      if (uniqueIds.length === 0) {
        return jsonResponse({ error: 'Не указан callId' }, 400);
      }

      const endedIds: string[] = [];
      let unauthorizedSingle = false;

      for (const cid of uniqueIds) {
        const callDoc = await db.getDoc(`calls/${cid}`).catch(() => null);
        if (!callDoc) continue;
        const isParticipant =
          String(callDoc.callerId || '') === verified.uid ||
          String(callDoc.calleeId || '') === verified.uid;
        if (!isParticipant) {
          if (uniqueIds.length === 1) unauthorizedSingle = true;
          continue;
        }
        if (callDoc.status !== 'ended') {
          await db
            .setDoc(
              `calls/${cid}`,
              {
                status: 'ended',
                isScreenSharing: false,
                callerScreenSharing: false,
                calleeScreenSharing: false,
                updatedAt: SERVER_TIMESTAMP_SENTINEL,
              },
              [
                'status',
                'isScreenSharing',
                'callerScreenSharing',
                'calleeScreenSharing',
                'updatedAt',
              ]
            )
            .catch(() => {});
        }
        endedIds.push(cid);
      }

      if (unauthorizedSingle && endedIds.length === 0) {
        return jsonResponse({ error: 'Нет доступа к завершению этого звонка' }, 403);
      }

      return jsonResponse({ ok: true, endedIds });
    }

    // -----------------------------------------------------------------------
    // POST /api/sync/state (Cross-device Web <-> Desktop local + server sync)
    // -----------------------------------------------------------------------
    if (pathname === '/api/sync/state') {
      const authUser = await authenticateSyncUser(request, env, deps);
      if (!authUser) {
        return jsonResponse({ error: 'Требуется авторизация для синхронизации' }, 401);
      }

      const store = getUserSyncStore();
      const existing = store.get(authUser.uid) || createEmptyUserSyncState(authUser.uid);
      const nextState = mergeIncomingUserSyncState(existing, authUser.uid, body);
      store.set(authUser.uid, nextState);
      persistUserSyncStoreToDisk();

      // Best-effort Firestore REST mirror when service account is configured
      void getAdminContext(env, deps)
        .then(({ db }) =>
          db.setDoc(`users/${authUser.uid}/app_state/sync`, {
            ...nextState,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          })
        )
        .catch(() => {});

      return jsonResponse({
        ok: true,
        uid: authUser.uid,
        authMode: authUser.authMode,
        serverTimeMs: Date.now(),
        state: nextState,
      });
    }

    return jsonResponse({ error: 'Неизвестный API-маршрут' }, 404);
  } catch (err: any) {
    const message = err?.message || 'Внутренняя ошибка сервера авторизации';
    const status = message.includes('FIRESTORE_PRECONDITION_FAILED')
      ? 409
      : message.includes('SERVER_FIREBASE_CREDENTIALS_NOT_CONFIGURED')
      ? 503
      : 500;
    return jsonResponse({ error: message }, status);
  }
}
