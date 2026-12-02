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
  sha256Hex,
  constantTimeEqual,
} from './firebaseAdminRest.js';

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

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function jsonResponse(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...CORS_HEADERS,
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
    rawAvatar.startsWith('https://') || rawAvatar.startsWith('http://') || rawAvatar.startsWith('/')
      ? rawAvatar.slice(0, 2000)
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

async function ensureAndSendSecurityBotMessage(
  db: FirestoreRestClient,
  uid: string,
  content: string,
  lastPreviewText: string,
  msgPrefix = 'msg_sec'
): Promise<void> {
  if (!uid) return;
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
  } catch {
    // non-fatal
  }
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
      requires2FaPin: Boolean(privDoc?.pinHash),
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

  return jsonResponse({
    status: 'approved',
    authMode: 'session_relay',
    uid: approvedUid,
    email: snapshot.email,
    displayName: snapshot.displayName,
    photoURL: snapshot.avatarUrl,
    requires2FaPin: Boolean(snapshot.pinHash),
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
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const fetchImpl = deps?.fetchFn || fetch;

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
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
      version: '7.6.0',
      firebaseProjectId: saTargets.projectId,
      firestoreDatabaseId: saTargets.databaseId,
      customAuthConfigured,
      qrRelayAvailable: true,
      ...(authConfigIssue ? { authConfigIssue } : {}),
      turnConfigured,
    });
  }

  if (pathname === '/api/turn-credentials' && (request.method === 'GET' || request.method === 'POST')) {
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
    // POST /api/auth/login
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/login') {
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
      } else if (privDoc && rawPassword.length >= 6) {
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
        followersCount: 0,
        followingCount: 0,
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
        darkMode: false,
        notificationsEnabled: true,
        soundEnabled: true,
        twoFactorEnabled: Boolean(pinHash),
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
    // POST /api/auth/recovery/challenge
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/recovery/challenge') {
      const rawIdentifier = String(body.identifier || '').trim();
      if (!rawIdentifier) {
        return jsonResponse({ error: 'Введите ваш @юзернейм, имя или почту' }, 400);
      }

      const { db, sa } = await getAdminContext(env, deps);
      const { uid, pubDoc, privDoc } = await findAccountByIdentifierServer(db, rawIdentifier);

      if (!pubDoc) {
        return jsonResponse({ error: 'Аккаунт с таким @юзернеймом, именем или почтой не найден!' }, 404);
      }

      const randBuf = new Uint32Array(1);
      crypto.getRandomValues(randBuf);
      const otpCode = String(100000 + (randBuf[0] % 900000));
      const expiresAt = Date.now() + 3 * 60 * 1000;

      const otpHash = await sha256Hex(`${uid}:${otpCode}`);
      const challengeToken = await signRecoveryChallengeToken(
        { uid, otpHash, exp: expiresAt },
        getRecoverySecret(env, sa)
      );

      // Persist single-use OTP challenge state with attempt counter (max 5 attempts)
      await db
        .setDoc(`auth_recovery_challenges/${uid}`, {
          uid,
          otpHash,
          expiresAtMs: expiresAt,
          attempts: 0,
          maxAttempts: 5,
          consumed: false,
          createdAtMs: Date.now(),
        })
        .catch(() => {});

      const uname = String(pubDoc.username || 'user');
      const maskedHint =
        uname.length > 2
          ? `@${uname[0]}${'*'.repeat(Math.max(2, uname.length - 2))}${uname[uname.length - 1]}`
          : `@${uname}`;

      // Best-effort notification to the user's Mender Security chat (auto-creates chat if missing)
      await ensureAndSendSecurityBotMessage(
        db,
        uid,
        `🔐 Запрос восстановления пароля\n• Код подтверждения (3 мин): ${otpCode}`,
        `🔐 Код восстановления пароля: ${otpCode}`,
        'msg_sec'
      );

      return jsonResponse({
        uid,
        maskedHint,
        requires2FaPin: Boolean(privDoc?.pinHash),
        requiresEmailOrUsernameCheck: uname,
        otpCode,
        expiresAt,
        challengeToken,
      });
    }

    // -----------------------------------------------------------------------
    // POST /api/auth/recovery/reset
    // -----------------------------------------------------------------------
    if (pathname === '/api/auth/recovery/reset') {
      const identifier = String(body.identifier || '').trim();
      const newPassword = String(body.newPassword || '');
      const confirmPassword = String(body.confirmPassword || '');
      const otpCode = String(body.otpCode || '').trim();
      const challengeToken = String(body.challengeToken || '');
      const pin2FA = String(body.pin2FA || '').replace(/\D/g, '');
      const ownerConfirmInput = String(body.ownerConfirmInput || '')
        .replace(/^@/, '')
        .trim()
        .toLowerCase();

      if (!identifier || !challengeToken) {
        return jsonResponse({ error: 'Срок действия проверки истёк. Запросите код заново.' }, 400);
      }

      const { db, sa } = await getAdminContext(env, deps);
      const tokenData = await verifyRecoveryChallengeToken(
        challengeToken,
        getRecoverySecret(env, sa)
      );
      if (!tokenData || Date.now() > tokenData.exp) {
        return jsonResponse(
          { error: 'Срок действия 6-значного кода истёк (3 мин). Запросите новый код.' },
          400
        );
      }

      const { uid, normalizedEmail, pubDoc, privDoc } = await findAccountByIdentifierServer(
        db,
        identifier
      );
      if (!pubDoc || uid !== tokenData.uid) {
        return jsonResponse({ error: 'Аккаунт не найден или не соответствует запросу восстановления!' }, 404);
      }

      const challengeDocPath = `auth_recovery_challenges/${uid}`;
      const challengeState = await db.getDoc(challengeDocPath).catch(() => null);
      if (challengeState) {
        if (challengeState.consumed || challengeState.otpHash !== tokenData.otpHash) {
          return jsonResponse(
            {
              error: 'Этот одноразовый 6-значный код уже был использован или заменён новым. Запросите код заново.',
              code: 'OTP_ALREADY_USED',
            },
            410
          );
        }
        const usedAttempts = Number(challengeState.attempts || 0);
        const maxAttempts = Number(challengeState.maxAttempts || 5);
        if (usedAttempts >= maxAttempts) {
          return jsonResponse(
            {
              error: 'Превышен лимит попыток ввода кода восстановления (5 из 5). Код аннулирован, запросите новый.',
              code: 'RECOVERY_OTP_LOCKED',
            },
            429
          );
        }
      }

      const recordFailedRecoveryAttemptServer = async (errMsg: string) => {
        if (challengeState) {
          const nextAttempts = Number(challengeState.attempts || 0) + 1;
          const maxAttempts = Number(challengeState.maxAttempts || 5);
          const locked = nextAttempts >= maxAttempts;
          await db
            .setDoc(challengeDocPath, {
              ...challengeState,
              attempts: nextAttempts,
              consumed: locked ? true : Boolean(challengeState.consumed),
              updatedAtMs: Date.now(),
            })
            .catch(() => {});
          if (locked) {
            return jsonResponse(
              {
                error: `${errMsg} Превышен лимит попыток (5 из 5) — одноразовый код аннулирован.`,
                code: 'RECOVERY_OTP_LOCKED',
                attemptsLeft: 0,
              },
              429
            );
          }
          return jsonResponse(
            {
              error: errMsg,
              attemptsLeft: Math.max(0, maxAttempts - nextAttempts),
            },
            401
          );
        }
        return jsonResponse({ error: errMsg }, 401);
      };

      const submittedHash = await sha256Hex(`${uid}:${otpCode}`);
      if (!otpCode || !constantTimeEqual(submittedHash, tokenData.otpHash)) {
        return await recordFailedRecoveryAttemptServer('Неверный 6-значный код безопасности!');
      }

      if (
        !ownerConfirmInput ||
        (ownerConfirmInput !== String(pubDoc.username || '').toLowerCase() &&
          ownerConfirmInput !== String(privDoc?.email || '').toLowerCase())
      ) {
        return await recordFailedRecoveryAttemptServer(
          'Неверно указан контрольный @username или почта владельца!'
        );
      }

      if (privDoc?.pinHash && privDoc?.pinSalt) {
        if (pin2FA.length < 4) {
          return await recordFailedRecoveryAttemptServer(
            'На аккаунте включён 2FA PIN-код — введите ваш PIN!'
          );
        }
        const pinOk = await verifyPinHashServer(
          pin2FA,
          String(privDoc.pinSalt),
          String(privDoc.pinHash)
        );
        if (!pinOk) {
          return await recordFailedRecoveryAttemptServer('Неверный 2FA PIN-код владельца!');
        }
      }

      const strengthErr = validateStrongPasswordServer(newPassword, pubDoc.username);
      if (strengthErr) {
        return jsonResponse({ error: strengthErr }, 400);
      }

      if (newPassword !== confirmPassword) {
        return jsonResponse({ error: 'Новый пароль и подтверждение не совпадают!' }, 400);
      }

      if (privDoc?.passwordHash && privDoc?.passwordSalt) {
        const sameAsOld = await verifyPasswordHashServer(
          newPassword,
          String(privDoc.passwordSalt),
          String(privDoc.passwordHash)
        );
        if (sameAsOld) {
          return jsonResponse({ error: 'Новый пароль не должен совпадать со старым паролем!' }, 400);
        }
      }

      const passwordSalt = generateSaltHex(16);
      const passwordHash = await hashPasswordServer(newPassword, passwordSalt);

      await Promise.all([
        db.setDoc(
          `users_private/${uid}`,
          {
            passwordHash,
            passwordSalt,
            updatedAt: SERVER_TIMESTAMP_SENTINEL,
          },
          ['passwordHash', 'passwordSalt', 'updatedAt']
        ),
        db.setDoc(
          `users/${uid}`,
          { status: 'online', updatedAt: SERVER_TIMESTAMP_SENTINEL },
          ['status', 'updatedAt']
        ),
        db
          .setDoc(challengeDocPath, {
            uid,
            otpHash: tokenData.otpHash,
            consumed: true,
            consumedAtMs: Date.now(),
          })
          .catch(() => {}),
        db
          .setDoc(`auth_login_lockouts/${uid}`, {
            uid,
            attempts: 0,
            lockedUntilMs: 0,
            updatedAtMs: Date.now(),
          })
          .catch(() => {}),
      ]);

      const customToken = await mintToken(sa, uid, {
        email_verified: true,
        mender_auth: 'recovery_reset',
      });

      return jsonResponse({
        customToken,
        uid,
        email: privDoc?.email || normalizedEmail,
        displayName: pubDoc.displayName,
        photoURL: pubDoc.avatarUrl,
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

          await ensureAndSendSecurityBotMessage(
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
        await ensureAndSendSecurityBotMessage(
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
