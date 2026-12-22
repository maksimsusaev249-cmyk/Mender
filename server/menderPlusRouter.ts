import {
  FirestoreRestClient,
  SERVER_TIMESTAMP_SENTINEL,
  ServerEnv,
  constantTimeEqual,
} from './firebaseAdminRest.js';

export type BadgeStyle = 'gold' | 'blue' | 'violet' | 'emerald' | 'ruby' | 'cosmic';
export type MenderPlusSource = 'trial' | 'gift' | 'giveaway' | 'paid' | 'none';
export type MenderPlusStatus = 'free' | 'trial' | 'active' | 'expired';

export const MENDER_PLUS_TRIAL_DAYS = 90;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MENDER_PLUS_TRIAL_MS = MENDER_PLUS_TRIAL_DAYS * DAY_MS;
export const FREE_DAILY_VIDEO_STORIES = 3;
export const PLUS_DAILY_VIDEO_STORIES = 20;
export const FREE_REACTION_LIMIT_PER_MSG = 1;
export const PLUS_REACTION_LIMIT_PER_MSG = 3;
export const STORY_TTL_MS = 24 * 60 * 60 * 1000;
const VALID_BADGE_STYLES = new Set<BadgeStyle>([
  'gold',
  'blue',
  'violet',
  'emerald',
  'ruby',
  'cosmic',
]);
const VALID_GIFT_DAYS = new Set([7, 30, 90]);
const VALID_TRIAL_DAYS = new Set([90, 180, 365]);

const PLAN_PRICES_RUB: Record<number, { rub: number; usdCents: number; title: string }> = {
  90: { rub: 799, usdCents: 999, title: 'Mender+ на 3 месяца' },
  180: { rub: 1390, usdCents: 1699, title: 'Mender+ на 6 месяцев' },
  365: { rub: 2490, usdCents: 2999, title: 'Mender+ на 12 месяцев' },
};

export interface MenderPlusStorageAdapter {
  db: FirestoreRestClient | null;
  getDoc: (path: string) => Promise<Record<string, any> | null>;
  setDoc: (path: string, data: Record<string, any>, updateMaskFields?: string[]) => Promise<void>;
  deleteDoc: (path: string) => Promise<void>;
  queryCollection: (
    collectionId: string,
    fieldPath?: string,
    op?: 'EQUAL' | 'IN',
    value?: unknown,
    limit?: number
  ) => Promise<Array<Record<string, any>>>;
}

export interface MenderPlusResolved {
  uid: string;
  isActive: boolean;
  isTrial: boolean;
  status: MenderPlusStatus;
  source: MenderPlusSource;
  expiresAtMs: number;
  daysLeft: number;
  trialUsed: boolean;
  canClaimTrial: boolean;
  badgeStyle: BadgeStyle;
  showBadge: boolean;
  reactionLimit: number;
  dailyVideoStoryLimit: number;
}

function getRelayDocsMap(): Map<string, { data: Record<string, any>; updatedAtMs: number }> {
  const g = globalThis as unknown as {
    __menderRelayDocs?: Map<string, { data: Record<string, any>; updatedAtMs: number }>;
  };
  if (!g.__menderRelayDocs) {
    g.__menderRelayDocs = new Map();
  }
  return g.__menderRelayDocs;
}

export function createMenderPlusStorage(db: FirestoreRestClient | null): MenderPlusStorageAdapter {
  const relayDocs = getRelayDocsMap();

  const resolveTs = (val: unknown, nowMs: number) =>
    val === SERVER_TIMESTAMP_SENTINEL || val === '__SERVER_TIMESTAMP__'
      ? { seconds: Math.floor(nowMs / 1000) }
      : val;

  return {
    db,
    async getDoc(docPath: string) {
      const clean = docPath.replace(/^\/+|\/+$/g, '');
      if (db) {
        const fromDb = await db.getDoc(clean).catch(() => null);
        if (fromDb) return fromDb;
      }
      return relayDocs.get(clean)?.data || null;
    },
    async setDoc(docPath: string, data: Record<string, any>, updateMaskFields?: string[]) {
      const clean = docPath.replace(/^\/+|\/+$/g, '');
      const nowMs = Date.now();
      const prev = relayDocs.get(clean)?.data || {};
      const resolvedData: Record<string, any> = {};
      for (const [k, v] of Object.entries(data)) {
        resolvedData[k] = resolveTs(v, nowMs);
      }
      relayDocs.set(clean, {
        data: updateMaskFields ? { ...prev, ...resolvedData } : resolvedData,
        updatedAtMs: nowMs,
      });
      if (db) {
        await db.setDoc(clean, data, updateMaskFields);
      }
    },
    async deleteDoc(docPath: string) {
      const clean = docPath.replace(/^\/+|\/+$/g, '');
      relayDocs.delete(clean);
      if (db) {
        await db.deleteDoc(clean).catch(() => {});
      }
    },
    async queryCollection(
      collectionId: string,
      fieldPath?: string,
      op?: 'EQUAL' | 'IN',
      value?: unknown,
      limit = 200
    ) {
      const byId = new Map<string, Record<string, any>>();
      if (db) {
        const rows = await db
          .runStructuredQuery(collectionId, fieldPath, op, value, limit)
          .catch(() => []);
        for (const r of rows) {
          const id = String(
            r.storyId || r.highlightId || r.giftId || r.giveawayId || r.paymentId || r.uid || ''
          );
          if (id) byId.set(id, r);
        }
      }
      const prefix = `${collectionId}/`;
      relayDocs.forEach((entry, key) => {
        if (!key.startsWith(prefix)) return;
        const remainder = key.slice(prefix.length);
        if (remainder.includes('/')) return;
        const docData = entry.data;
        if (!docData) return;
        if (fieldPath && op === 'EQUAL' && docData[fieldPath] !== value) return;
        if (fieldPath && op === 'IN' && Array.isArray(value) && !value.includes(docData[fieldPath])) {
          return;
        }
        const id = String(
          docData.storyId ||
            docData.highlightId ||
            docData.giftId ||
            docData.giveawayId ||
            docData.paymentId ||
            remainder
        );
        if (!byId.has(id)) {
          byId.set(id, docData);
        }
      });
      return Array.from(byId.values()).slice(0, limit);
    },
  };
}

export function secureRandomInt(maxExclusive: number): number {
  if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
    throw new Error('maxExclusive must be a positive integer');
  }
  if (maxExclusive === 1) return 0;
  const maxUint32 = 0xffffffff;
  const limit = maxUint32 - (maxUint32 % maxExclusive);
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    const val = buf[0];
    if (val < limit) {
      return val % maxExclusive;
    }
  }
}

export function generateServerId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${Date.now().toString(36)}_${hex}`;
}

export function getDateKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function computeMenderPlusFromDocs(
  uid: string,
  pubDoc: Record<string, any> | null,
  privDoc: Record<string, any> | null,
  nowMs: number = Date.now()
): MenderPlusResolved {
  const rawExpires = Number(
    privDoc?.menderPlusExpiresAtMs ?? pubDoc?.menderPlusExpiresAtMs ?? 0
  );
  const expiresAtMs = Number.isFinite(rawExpires) && rawExpires > 0 ? rawExpires : 0;
  const trialUsed = Boolean(privDoc?.menderPlusTrialUsed ?? pubDoc?.menderPlusTrialUsed ?? false);
  const rawSource = String(
    privDoc?.menderPlusSource || pubDoc?.menderPlusSource || 'none'
  ) as MenderPlusSource;
  const isActive = expiresAtMs > nowMs;
  const remainingMs = isActive ? expiresAtMs - nowMs : 0;
  const daysLeft = isActive ? Math.max(1, Math.ceil(remainingMs / DAY_MS)) : 0;
  const isTrial = isActive && rawSource === 'trial';

  let status: MenderPlusStatus = 'free';
  if (isActive) {
    status = isTrial ? 'trial' : 'active';
  } else if (expiresAtMs > 0 || trialUsed) {
    status = 'expired';
  }

  const rawBadge = String(pubDoc?.menderPlusBadgeStyle || 'gold') as BadgeStyle;
  const badgeStyle: BadgeStyle = VALID_BADGE_STYLES.has(rawBadge) ? rawBadge : 'gold';
  const showBadge = isActive && pubDoc?.menderPlusShowBadge !== false;

  return {
    uid,
    isActive,
    isTrial,
    status,
    source: isActive || expiresAtMs > 0 ? rawSource : 'none',
    expiresAtMs,
    daysLeft,
    trialUsed,
    canClaimTrial: !trialUsed && !isActive,
    badgeStyle,
    showBadge,
    reactionLimit: isActive ? PLUS_REACTION_LIMIT_PER_MSG : FREE_REACTION_LIMIT_PER_MSG,
    dailyVideoStoryLimit: isActive ? PLUS_DAILY_VIDEO_STORIES : FREE_DAILY_VIDEO_STORIES,
  };
}

export async function resolveUserMenderPlusStatus(
  storage: MenderPlusStorageAdapter,
  uid: string,
  nowMs: number = Date.now()
): Promise<MenderPlusResolved> {
  const [pubDoc, privDoc] = await Promise.all([
    storage.getDoc(`users/${uid}`),
    storage.getDoc(`users_private/${uid}`),
  ]);
  return computeMenderPlusFromDocs(uid, pubDoc, privDoc, nowMs);
}

export async function grantMenderPlusDays(
  storage: MenderPlusStorageAdapter,
  uid: string,
  days: number,
  source: Exclude<MenderPlusSource, 'none'>,
  extraPrivate?: Record<string, any>,
  nowMs: number = Date.now()
): Promise<MenderPlusResolved> {
  const [pubDoc, privDoc] = await Promise.all([
    storage.getDoc(`users/${uid}`),
    storage.getDoc(`users_private/${uid}`),
  ]);

  const currentExp = Number(privDoc?.menderPlusExpiresAtMs ?? pubDoc?.menderPlusExpiresAtMs ?? 0);
  const baseMs = Number.isFinite(currentExp) && currentExp > nowMs ? currentExp : nowMs;
  const nextExpiresAtMs = baseMs + days * DAY_MS;
  const nextStatus: MenderPlusStatus = source === 'trial' ? 'trial' : 'active';
  const trialUsed = Boolean(
    privDoc?.menderPlusTrialUsed || pubDoc?.menderPlusTrialUsed || source === 'trial'
  );
  const badgeStyle: BadgeStyle = VALID_BADGE_STYLES.has(pubDoc?.menderPlusBadgeStyle)
    ? pubDoc?.menderPlusBadgeStyle
    : 'gold';
  const showBadge = pubDoc?.menderPlusShowBadge !== false;

  const pubFields: Record<string, any> = {
    menderPlusStatus: nextStatus,
    menderPlusExpiresAtMs: nextExpiresAtMs,
    menderPlusTrialUsed: trialUsed,
    menderPlusSource: source,
    menderPlusBadgeStyle: badgeStyle,
    menderPlusShowBadge: showBadge,
    updatedAt: SERVER_TIMESTAMP_SENTINEL,
  };
  if (pubDoc) {
    await storage.setDoc(`users/${uid}`, pubFields, Object.keys(pubFields));
  } else {
    // Store minimal relay entry if full profile doc is not yet in Firestore
    await storage.setDoc(`users/${uid}`, { uid, ...pubFields });
  }

  const privFields: Record<string, any> = {
    menderPlusTrialUsed: trialUsed,
    menderPlusExpiresAtMs: nextExpiresAtMs,
    menderPlusSource: source,
    ...(source === 'trial' && !privDoc?.menderPlusTrialStartedAtMs
      ? { menderPlusTrialStartedAtMs: nowMs }
      : {}),
    ...(extraPrivate || {}),
    updatedAt: SERVER_TIMESTAMP_SENTINEL,
  };
  if (privDoc) {
    await storage.setDoc(`users_private/${uid}`, privFields, Object.keys(privFields));
  } else {
    await storage.setDoc(`users_private/${uid}`, { uid, ...privFields });
  }

  return computeMenderPlusFromDocs(
    uid,
    { ...(pubDoc || {}), ...pubFields },
    { ...(privDoc || {}), ...privFields },
    nowMs
  );
}

function getBillingConfig(env: ServerEnv) {
  const stripeConfigured = Boolean((env.STRIPE_SECRET_KEY || '').trim());
  const yookassaConfigured = Boolean(
    (env.YOOKASSA_SHOP_ID || '').trim() && (env.YOOKASSA_SECRET_KEY || '').trim()
  );
  return {
    stripeConfigured,
    yookassaConfigured,
    anyConfigured: stripeConfigured || yookassaConfigured,
  };
}

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function verifyStripeWebhookSignature(
  rawBody: string,
  sigHeader: string,
  secret: string
): Promise<boolean> {
  if (!sigHeader || !secret) return false;
  const parts = sigHeader.split(',').map(p => p.trim());
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of parts) {
    if (part.startsWith('t=')) timestamp = part.slice(2);
    else if (part.startsWith('v1=')) signatures.push(part.slice(3));
  }
  if (!timestamp || signatures.length === 0) return false;
  const tsSec = Number(timestamp);
  if (!Number.isFinite(tsSec) || Math.abs(Math.floor(Date.now() / 1000) - tsSec) > 600) {
    return false;
  }
  const signedPayload = `${timestamp}.${rawBody}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signedPayload));
  const expectedHex = Array.from(new Uint8Array(sigBuf))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
  return signatures.some(sig => constantTimeEqual(sig, expectedHex));
}

export async function handleMenderPlusRoute(params: {
  request: Request;
  pathname: string;
  url: URL;
  env: ServerEnv;
  authUser: { uid: string; authMode: string } | null;
  db: FirestoreRestClient | null;
  fetchImpl?: typeof fetch;
}): Promise<Response | null> {
  const { request, pathname, url, env, authUser, db } = params;
  const fetchFn = params.fetchImpl || fetch;
  if (!pathname.startsWith('/api/mender-plus/')) {
    return null;
  }

  const storage = createMenderPlusStorage(db);
  const nowMs = Date.now();
  const billing = getBillingConfig(env);

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/billing/webhook (Real Stripe / YooKassa webhook)
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/billing/webhook' && request.method === 'POST') {
    const rawBody = await request.text();
    const stripeSig = request.headers.get('Stripe-Signature') || '';
    let parsed: Record<string, any> = {};
    try {
      parsed = rawBody ? (JSON.parse(rawBody) as Record<string, any>) : {};
    } catch {
      return jsonResp({ error: 'Invalid webhook payload' }, 400);
    }

    if (stripeSig) {
      const secret = (env.STRIPE_WEBHOOK_SECRET || '').trim();
      if (!secret) {
        return jsonResp({ error: 'STRIPE_WEBHOOK_SECRET is not configured' }, 503);
      }
      const valid = await verifyStripeWebhookSignature(rawBody, stripeSig, secret);
      if (!valid) {
        return jsonResp({ error: 'Invalid Stripe webhook signature' }, 401);
      }
      if (parsed.type === 'checkout.session.completed') {
        const sessionObj = parsed.data?.object || {};
        const paymentId = String(sessionObj.metadata?.paymentId || '').trim();
        const uid = String(sessionObj.metadata?.uid || '').trim();
        const planDays = Number(sessionObj.metadata?.planDays || 30);
        if (paymentId && uid && sessionObj.payment_status === 'paid') {
          const existingPay = await storage.getDoc(`mender_plus_payments/${paymentId}`);
          if (existingPay && existingPay.status !== 'paid') {
            await storage.setDoc(
              `mender_plus_payments/${paymentId}`,
              { status: 'paid', paidAtMs: nowMs, updatedAt: SERVER_TIMESTAMP_SENTINEL },
              ['status', 'paidAtMs', 'updatedAt']
            );
            await grantMenderPlusDays(
              storage,
              uid,
              [30, 90, 365].includes(planDays) ? planDays : 30,
              'paid',
              { menderPlusLastPaymentId: paymentId },
              nowMs
            );
          }
        }
      }
      return jsonResp({ ok: true, received: true });
    }

    // YooKassa webhook verification: re-verify payment status directly with YooKassa API
    if (parsed.event === 'payment.succeeded' && parsed.object?.id) {
      const shopId = (env.YOOKASSA_SHOP_ID || '').trim();
      const shopSecret = (env.YOOKASSA_SECRET_KEY || '').trim();
      if (!shopId || !shopSecret) {
        return jsonResp({ error: 'YooKassa credentials are not configured' }, 503);
      }
      const yooId = String(parsed.object.id).trim();
      const verifyResp = await fetchFn(`https://api.yookassa.ru/v3/payments/${encodeURIComponent(yooId)}`, {
        headers: {
          Authorization: `Basic ${btoa(`${shopId}:${shopSecret}`)}`,
        },
      });
      if (!verifyResp.ok) {
        return jsonResp({ error: 'Failed to verify YooKassa payment' }, 401);
      }
      const verifiedPayment = (await verifyResp.json()) as Record<string, any>;
      if (verifiedPayment.status === 'succeeded' && verifiedPayment.paid) {
        const paymentId = String(verifiedPayment.metadata?.paymentId || '').trim();
        const uid = String(verifiedPayment.metadata?.uid || '').trim();
        const planDays = Number(verifiedPayment.metadata?.planDays || 30);
        if (paymentId && uid) {
          const existingPay = await storage.getDoc(`mender_plus_payments/${paymentId}`);
          if (existingPay && existingPay.status !== 'paid') {
            await storage.setDoc(
              `mender_plus_payments/${paymentId}`,
              { status: 'paid', paidAtMs: nowMs, updatedAt: SERVER_TIMESTAMP_SENTINEL },
              ['status', 'paidAtMs', 'updatedAt']
            );
            await grantMenderPlusDays(
              storage,
              uid,
              [30, 90, 365].includes(planDays) ? planDays : 30,
              'paid',
              { menderPlusLastPaymentId: paymentId },
              nowMs
            );
          }
        }
      }
      return jsonResp({ ok: true, received: true });
    }

    return jsonResp({ error: 'Unsupported webhook event or missing signature' }, 400);
  }

  // All remaining /api/mender-plus/* routes require authenticated user
  if (!authUser?.uid) {
    return jsonResp({ error: 'Требуется авторизация' }, 401);
  }
  const uid = authUser.uid;

  // -----------------------------------------------------------------------
  // GET /api/mender-plus/status
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/status' && request.method === 'GET') {
    const status = await resolveUserMenderPlusStatus(storage, uid, nowMs);
    const dateKey = getDateKey(nowMs);
    const quotaDoc = await storage.getDoc(`mender_plus_daily_quotas/${uid}_${dateKey}`);
    const usedVideo = Number(quotaDoc?.videoStoriesCount || 0);
    return jsonResp({
      ok: true,
      status: {
        ...status,
        todayVideoStoriesUsed: usedVideo,
        todayVideoStoriesRemaining: Math.max(0, status.dailyVideoStoryLimit - usedVideo),
        billing,
      },
    });
  }

  // -----------------------------------------------------------------------
  // GET /api/mender-plus/billing/config
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/billing/config' && request.method === 'GET') {
    return jsonResp({
      ok: true,
      billing,
      plans: Object.entries(PLAN_PRICES_RUB).map(([days, info]) => ({
        days: Number(days),
        priceRub: info.rub,
        priceUsdCents: info.usdCents,
        title: info.title,
      })),
    });
  }

  // -----------------------------------------------------------------------
  // GET /api/mender-plus/stories/list
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/stories/list' && request.method === 'GET') {
    const ownerTypeFilter = (url.searchParams.get('ownerType') || '').trim();
    const ownerIdFilter = (url.searchParams.get('ownerId') || '').trim();
    const allStories = await storage.queryCollection(
      'mender_stories',
      ownerIdFilter ? 'ownerId' : undefined,
      ownerIdFilter ? 'EQUAL' : undefined,
      ownerIdFilter || undefined,
      200
    );
    const activeStories = allStories
      .filter(s => {
        if (!s || Number(s.expiresAtMs || 0) <= nowMs) return false;
        if (ownerTypeFilter && s.ownerType !== ownerTypeFilter) return false;
        if (ownerIdFilter && s.ownerId !== ownerIdFilter) return false;
        return true;
      })
      .sort((a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0));

    // Enrich author badge details cleanly if available
    const status = await resolveUserMenderPlusStatus(storage, uid, nowMs);
    const dateKey = getDateKey(nowMs);
    const quotaDoc = await storage.getDoc(`mender_plus_daily_quotas/${uid}_${dateKey}`);
    const usedVideo = Number(quotaDoc?.videoStoriesCount || 0);

    return jsonResp({
      ok: true,
      stories: activeStories,
      quota: {
        usedVideoStoriesToday: usedVideo,
        dailyVideoStoryLimit: status.dailyVideoStoryLimit,
        remainingVideoStoriesToday: Math.max(0, status.dailyVideoStoryLimit - usedVideo),
        isMenderPlus: status.isActive,
      },
    });
  }

  // -----------------------------------------------------------------------
  // GET /api/mender-plus/highlights/list
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/highlights/list' && request.method === 'GET') {
    const ownerTypeFilter = (url.searchParams.get('ownerType') || '').trim();
    const ownerIdFilter = (url.searchParams.get('ownerId') || '').trim();

    if (ownerTypeFilter === 'user' && ownerIdFilter && ownerIdFilter !== uid) {
      const ownerDoc = await storage.getDoc(`users/${ownerIdFilter}`).catch(() => null);
      const privacy = String(ownerDoc?.privacyHighlights || 'everyone');
      let allowed = true;
      if (privacy === 'only_me' || privacy === 'nobody') {
        allowed = false;
      } else if (privacy === 'friends' || privacy === 'followers') {
        const conn = await storage
          .getDoc(`users/${ownerIdFilter}/connections/${uid}`)
          .catch(() => null);
        const rel = String(conn?.relation || '');
        allowed = privacy === 'friends' ? rel === 'friend' : rel === 'friend' || rel === 'follower';
      }
      if (!allowed) {
        return jsonResp({
          ok: true,
          highlights: [],
          hiddenByPrivacy: true,
          ownerHasMenderPlus: false,
        });
      }
    }

    const rows = await storage.queryCollection(
      'mender_highlights',
      ownerIdFilter ? 'ownerId' : undefined,
      ownerIdFilter ? 'EQUAL' : undefined,
      ownerIdFilter || undefined,
      100
    );
    const highlights = rows
      .filter(h => {
        if (!h || !h.highlightId) return false;
        if (ownerTypeFilter && h.ownerType !== ownerTypeFilter) return false;
        if (ownerIdFilter && h.ownerId !== ownerIdFilter) return false;
        return true;
      })
      .sort((a, b) => Number(b.updatedAtMs || b.createdAtMs || 0) - Number(a.updatedAtMs || a.createdAtMs || 0));

    let ownerHasMenderPlus = false;
    if (ownerIdFilter) {
      if (ownerTypeFilter === 'channel') {
        const ch = await storage.getDoc(`chats/${ownerIdFilter}`);
        if (ch?.ownerId) {
          ownerHasMenderPlus = (await resolveUserMenderPlusStatus(storage, String(ch.ownerId), nowMs)).isActive;
        }
      } else if (ownerTypeFilter === 'community') {
        const comm = await storage.getDoc(`communities/${ownerIdFilter}`);
        if (comm?.ownerId) {
          ownerHasMenderPlus = (await resolveUserMenderPlusStatus(storage, String(comm.ownerId), nowMs)).isActive;
        }
      } else {
        ownerHasMenderPlus = (await resolveUserMenderPlusStatus(storage, ownerIdFilter, nowMs)).isActive;
      }
    }

    return jsonResp({
      ok: true,
      highlights,
      ownerHasMenderPlus,
    });
  }

  // -----------------------------------------------------------------------
  // GET /api/mender-plus/gifts/list?chatId=...
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/gifts/list' && request.method === 'GET') {
    const chatId = (url.searchParams.get('chatId') || '').trim();
    const rows = await storage.queryCollection(
      'mender_plus_gifts',
      chatId ? 'chatId' : undefined,
      chatId ? 'EQUAL' : undefined,
      chatId || undefined,
      100
    );
    const gifts = rows.filter(
      g => String(g.senderId || '') === uid || String(g.recipientId || '') === uid
    );
    return jsonResp({ ok: true, gifts });
  }

  // -----------------------------------------------------------------------
  // GET /api/mender-plus/giveaways/list?chatId=...
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/giveaways/list' && request.method === 'GET') {
    const chatId = (url.searchParams.get('chatId') || '').trim();
    const rows = await storage.queryCollection(
      'mender_plus_giveaways',
      chatId ? 'chatId' : undefined,
      chatId ? 'EQUAL' : undefined,
      chatId || undefined,
      50
    );
    const giveaways = rows.sort(
      (a, b) => Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0)
    );
    return jsonResp({ ok: true, giveaways });
  }

  if (request.method !== 'POST') {
    return jsonResp({ error: 'Method not allowed' }, 405);
  }

  let body: Record<string, any> = {};
  try {
    const raw = await request.text();
    body = raw ? (JSON.parse(raw) as Record<string, any>) : {};
  } catch {
    return jsonResp({ error: 'Некорректное JSON-тело запроса' }, 400);
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/trial/claim
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/trial/claim') {
    const requestedTrialDays = body.trialDays !== undefined ? Number(body.trialDays) : 90;
    if (!VALID_TRIAL_DAYS.has(requestedTrialDays)) {
      return jsonResp(
        { error: 'Выберите срок пробного периода: 3, 6 или 12 месяцев (90, 180 или 365 дней).' },
        400
      );
    }
    const current = await resolveUserMenderPlusStatus(storage, uid, nowMs);
    if (current.trialUsed) {
      return jsonResp(
        {
          error: 'Бесплатный пробный период Mender+ доступен только один раз на аккаунт.',
          code: 'TRIAL_ALREADY_USED',
          status: current,
        },
        409
      );
    }
    if (current.isActive) {
      return jsonResp(
        {
          error: 'На вашем аккаунте уже активна подписка Mender+.',
          code: 'ALREADY_ACTIVE',
          status: current,
        },
        409
      );
    }

    const granted = await grantMenderPlusDays(storage, uid, requestedTrialDays, 'trial', undefined, nowMs);
    const quotaDoc = await storage.getDoc(`mender_plus_daily_quotas/${uid}_${getDateKey(nowMs)}`);
    const usedVideo = Number(quotaDoc?.videoStoriesCount || 0);
    return jsonResp({
      ok: true,
      status: {
        ...granted,
        todayVideoStoriesUsed: usedVideo,
        todayVideoStoriesRemaining: Math.max(0, granted.dailyVideoStoryLimit - usedVideo),
        billing,
      },
    });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/badge
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/badge') {
    const current = await resolveUserMenderPlusStatus(storage, uid, nowMs);
    if (!current.isActive) {
      return jsonResp(
        { error: 'Настройка значка звёздочки доступна только с активной подпиской Mender+.', code: 'MENDER_PLUS_REQUIRED' },
        403
      );
    }
    const badgeStyle = String(body.badgeStyle || 'gold').trim() as BadgeStyle;
    if (!VALID_BADGE_STYLES.has(badgeStyle)) {
      return jsonResp({ error: 'Неизвестный стиль значка звёздочки' }, 400);
    }
    const showBadge = typeof body.showBadge === 'boolean' ? body.showBadge : true;

    const pubDoc = await storage.getDoc(`users/${uid}`);
    const fields = {
      menderPlusBadgeStyle: badgeStyle,
      menderPlusShowBadge: showBadge,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };
    if (pubDoc) {
      await storage.setDoc(`users/${uid}`, fields, Object.keys(fields));
    } else {
      await storage.setDoc(`users/${uid}`, { uid, ...fields });
    }
    const updated = await resolveUserMenderPlusStatus(storage, uid, nowMs);
    return jsonResp({ ok: true, status: updated });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/stories/publish
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/stories/publish') {
    const ownerType = String(body.ownerType || 'user').trim();
    const ownerId = String(body.ownerId || uid).trim();
    const mediaType = String(body.mediaType || '').trim();
    const mediaUrl = String(body.mediaUrl || '').trim();
    const caption = String(body.caption || '').trim().slice(0, 400);
    const durationSec = Math.max(1, Math.round(Number(body.durationSec || 5)));

    if (!['user', 'channel', 'community'].includes(ownerType)) {
      return jsonResp({ error: 'Некорректный тип владельца истории' }, 400);
    }
    if (!/^[a-zA-Z0-9_-]{2,128}$/.test(ownerId)) {
      return jsonResp({ error: 'Некорректный идентификатор владельца истории' }, 400);
    }
    if (mediaType !== 'video' && mediaType !== 'image') {
      return jsonResp({ error: 'Поддерживаются только видеоролики и изображения' }, 400);
    }
    if (!mediaUrl || mediaUrl.length > 950000) {
      return jsonResp({ error: 'Медиафайл не выбран или не удалось обработать источник' }, 400);
    }
    if (
      mediaUrl.toLowerCase().startsWith('idb://') ||
      mediaUrl.toLowerCase().startsWith('blob:') ||
      mediaUrl.toLowerCase().startsWith('data:video/')
    ) {
      return jsonResp(
        { error: 'Нельзя публиковать локальную ссылку. Загрузите медиафайл в Firebase Storage.' },
        400
      );
    }

    const userPub = await storage.getDoc(`users/${uid}`);
    const callerStatus = await resolveUserMenderPlusStatus(storage, uid, nowMs);

    let targetName = String(userPub?.displayName || body.authorName || 'Пользователь').slice(0, 100);
    let targetAvatar = String(userPub?.avatarUrl || body.authorAvatar || '').slice(0, 2000);

    if (ownerType === 'user') {
      if (ownerId !== uid) {
        return jsonResp({ error: 'Нельзя публиковать историю от имени другого пользователя' }, 403);
      }
    } else if (ownerType === 'channel') {
      const chat = await storage.getDoc(`chats/${ownerId}`);
      if (!chat || chat.type !== 'channel') {
        return jsonResp({ error: 'Канал не найден' }, 404);
      }
      if (String(chat.ownerId || '') !== uid) {
        return jsonResp(
          { error: 'Публиковать истории от имени канала может только текущий владелец канала' },
          403
        );
      }
      targetName = String(chat.name || 'Канал').slice(0, 100);
      targetAvatar = String(chat.avatarUrl || '').slice(0, 2000);
    } else if (ownerType === 'community') {
      const community = await storage.getDoc(`communities/${ownerId}`);
      if (!community) {
        return jsonResp({ error: 'Сообщество не найдено' }, 404);
      }
      if (String(community.ownerId || '') !== uid) {
        return jsonResp(
          { error: 'Публиковать истории от имени сообщества может только текущий владелец сообщества' },
          403
        );
      }
      targetName = String(community.name || 'Сообщество').slice(0, 100);
      targetAvatar = String(community.avatarUrl || '').slice(0, 2000);
    }

    // Track daily stats without enforcing artificial story limits
    const dateKey = getDateKey(nowMs);
    const quotaId = `${uid}_${dateKey}`;
    const quotaDoc = await storage.getDoc(`mender_plus_daily_quotas/${quotaId}`);
    const currentVideoCount = Number(quotaDoc?.videoStoriesCount || 0);
    const currentTotalCount = Number(quotaDoc?.totalStoriesCount || 0);

    const nextVideoCount = mediaType === 'video' ? currentVideoCount + 1 : currentVideoCount;
    const nextTotalCount = currentTotalCount + 1;
    await storage.setDoc(`mender_plus_daily_quotas/${quotaId}`, {
      quotaId,
      uid,
      dateKey,
      videoStoriesCount: nextVideoCount,
      totalStoriesCount: nextTotalCount,
      updatedAtMs: nowMs,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    });

    const storyId = generateServerId('st');
    const storyDoc = {
      storyId,
      ownerType,
      ownerId,
      authorId: uid,
      authorName: String(userPub?.displayName || body.authorName || 'Пользователь').slice(0, 80),
      authorAvatar: String(userPub?.avatarUrl || body.authorAvatar || '').slice(0, 2000),
      authorBadgeStyle: callerStatus.badgeStyle,
      authorHasMenderPlus: callerStatus.showBadge,
      targetName,
      targetAvatar,
      mediaType,
      mediaUrl,
      caption,
      durationSec,
      createdAtMs: nowMs,
      expiresAtMs: nowMs + STORY_TTL_MS,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    await storage.setDoc(`mender_stories/${storyId}`, storyDoc);

    return jsonResp({
      ok: true,
      story: { ...storyDoc, createdAt: { seconds: Math.floor(nowMs / 1000) } },
      quota: {
        usedVideoStoriesToday: nextVideoCount,
        dailyVideoStoryLimit: callerStatus.dailyVideoStoryLimit,
        remainingVideoStoriesToday: Math.max(0, callerStatus.dailyVideoStoryLimit - nextVideoCount),
        isMenderPlus: callerStatus.isActive,
      },
    });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/stories/delete
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/stories/delete') {
    const storyId = String(body.storyId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(storyId)) {
      return jsonResp({ error: 'Некорректный идентификатор истории' }, 400);
    }
    const story = await storage.getDoc(`mender_stories/${storyId}`);
    if (!story) {
      return jsonResp({ error: 'История не найдена' }, 404);
    }
    let canDelete = String(story.authorId || '') === uid;
    if (!canDelete && story.ownerType === 'channel') {
      const chat = await storage.getDoc(`chats/${story.ownerId}`);
      canDelete = Boolean(chat && String(chat.ownerId || '') === uid);
    } else if (!canDelete && story.ownerType === 'community') {
      const comm = await storage.getDoc(`communities/${story.ownerId}`);
      canDelete = Boolean(comm && String(comm.ownerId || '') === uid);
    }
    if (!canDelete) {
      return jsonResp({ error: 'Нет прав на удаление этой истории' }, 403);
    }
    await storage.deleteDoc(`mender_stories/${storyId}`);
    return jsonResp({ ok: true, storyId });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/stories/migrate-url
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/stories/migrate-url') {
    const storyId = String(body.storyId || '').trim();
    const mediaUrl = String(body.mediaUrl || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(storyId)) {
      return jsonResp({ error: 'Некорректный идентификатор истории' }, 400);
    }
    if (!mediaUrl || mediaUrl.length > 950000 || !/^https?:\/\//i.test(mediaUrl)) {
      return jsonResp({ error: 'Требуется корректный облачный URL (https://)' }, 400);
    }
    const story = await storage.getDoc(`mender_stories/${storyId}`);
    if (!story) {
      return jsonResp({ error: 'История не найдена' }, 404);
    }
    let canEdit = String(story.authorId || '') === uid;
    if (!canEdit && story.ownerType === 'channel') {
      const chat = await storage.getDoc(`chats/${story.ownerId}`);
      canEdit = Boolean(chat && String(chat.ownerId || '') === uid);
    } else if (!canEdit && story.ownerType === 'community') {
      const comm = await storage.getDoc(`communities/${story.ownerId}`);
      canEdit = Boolean(comm && String(comm.ownerId || '') === uid);
    }
    if (!canEdit) {
      return jsonResp({ error: 'Нет прав на обновление этой истории' }, 403);
    }
    const updated = {
      ...story,
      mediaUrl,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };
    await storage.setDoc(`mender_stories/${storyId}`, updated);
    return jsonResp({ ok: true, storyId, mediaUrl });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/highlights/save (Create or edit Highlight — Mender+ only)
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/highlights/save') {
    const ownerType = String(body.ownerType || 'user').trim();
    const ownerId = String(body.ownerId || uid).trim();
    const title = String(body.title || '').trim().slice(0, 60);
    const coverUrl = String(body.coverUrl || '').trim().slice(0, 800000);
    const rawHighlightId = String(body.highlightId || '').trim();
    const rawItems = Array.isArray(body.items) ? body.items : [];

    if (!['user', 'channel', 'community'].includes(ownerType)) {
      return jsonResp({ error: 'Некорректный тип владельца подборки' }, 400);
    }
    if (!/^[a-zA-Z0-9_-]{2,128}$/.test(ownerId)) {
      return jsonResp({ error: 'Некорректный идентификатор владельца' }, 400);
    }
    if (!title) {
      return jsonResp({ error: 'Введите название подборки «Актуальное»' }, 400);
    }

    if (ownerType === 'user') {
      if (ownerId !== uid) {
        return jsonResp({ error: 'Нельзя изменять подборки чужого профиля' }, 403);
      }
    } else if (ownerType === 'channel') {
      const chat = await storage.getDoc(`chats/${ownerId}`);
      if (!chat || String(chat.ownerId || '') !== uid) {
        return jsonResp({ error: 'Только владелец канала может управлять «Актуальным»' }, 403);
      }
    } else if (ownerType === 'community') {
      const comm = await storage.getDoc(`communities/${ownerId}`);
      if (!comm || String(comm.ownerId || '') !== uid) {
        return jsonResp({ error: 'Только владелец сообщества может управлять «Актуальным»' }, 403);
      }
    }



    const items = rawItems
      .filter((it: any) => it && typeof it === 'object' && typeof it.mediaUrl === 'string' && it.mediaUrl.length > 0 && it.mediaUrl.length <= 950000)
      .map((it: any, idx: number) => ({
        storyId: String(it.storyId || `item_${idx}_${nowMs}`).slice(0, 128),
        mediaType: it.mediaType === 'video' ? 'video' : 'image',
        mediaUrl: String(it.mediaUrl),
        caption: String(it.caption || '').slice(0, 400),
        createdAtMs: Number(it.createdAtMs || nowMs),
      }));

    let existing: Record<string, any> | null = null;
    const highlightId =
      rawHighlightId && /^[a-zA-Z0-9_-]{3,128}$/.test(rawHighlightId)
        ? rawHighlightId
        : generateServerId('hl');

    if (rawHighlightId) {
      existing = await storage.getDoc(`mender_highlights/${highlightId}`);
      if (existing && (existing.ownerType !== ownerType || existing.ownerId !== ownerId)) {
        return jsonResp({ error: 'Подборка принадлежит другому объекту' }, 403);
      }
    }

    const existingLegacyUrls = new Set<string>();
    if (existing) {
      if (typeof existing.coverUrl === 'string' && existing.coverUrl.toLowerCase().startsWith('idb://')) {
        existingLegacyUrls.add(existing.coverUrl);
      }
      if (Array.isArray(existing.items)) {
        for (const it of existing.items) {
          if (it && typeof it.mediaUrl === 'string' && it.mediaUrl.toLowerCase().startsWith('idb://')) {
            existingLegacyUrls.add(it.mediaUrl);
          }
        }
      }
    }

    if (
      (coverUrl.toLowerCase().startsWith('idb://') && !existingLegacyUrls.has(coverUrl)) ||
      coverUrl.toLowerCase().startsWith('blob:') ||
      coverUrl.toLowerCase().startsWith('data:video/')
    ) {
      return jsonResp(
        { error: 'Нельзя сохранять локальную ссылку для обложки подборки. Загрузите файл в Firebase Storage.' },
        400
      );
    }

    const hasNewLocalItem = items.some(
      (it: any) =>
        (it.mediaUrl.toLowerCase().startsWith('idb://') && !existingLegacyUrls.has(it.mediaUrl)) ||
        it.mediaUrl.toLowerCase().startsWith('blob:') ||
        it.mediaUrl.toLowerCase().startsWith('data:video/')
    );
    if (hasNewLocalItem) {
      return jsonResp(
        { error: 'Нельзя сохранять локальную ссылку в «Актуальное». Загрузите файл в Firebase Storage.' },
        400
      );
    }

    const resolvedCover = coverUrl || items[0]?.mediaUrl || '';
    const docData = {
      highlightId,
      ownerType,
      ownerId,
      title,
      coverUrl: resolvedCover,
      items,
      createdBy: existing?.createdBy || uid,
      createdAtMs: existing?.createdAtMs || nowMs,
      updatedAtMs: nowMs,
      createdAt: existing?.createdAt || SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    await storage.setDoc(`mender_highlights/${highlightId}`, docData);
    return jsonResp({ ok: true, highlight: docData });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/highlights/delete
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/highlights/delete') {
    const highlightId = String(body.highlightId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(highlightId)) {
      return jsonResp({ error: 'Некорректный идентификатор подборки' }, 400);
    }
    const existing = await storage.getDoc(`mender_highlights/${highlightId}`);
    if (!existing) {
      return jsonResp({ error: 'Подборка не найдена' }, 404);
    }

    if (existing.ownerType === 'user' && String(existing.ownerId) !== uid) {
      return jsonResp({ error: 'Нет прав на удаление этой подборки' }, 403);
    } else if (existing.ownerType === 'channel') {
      const chat = await storage.getDoc(`chats/${existing.ownerId}`);
      if (!chat || String(chat.ownerId || '') !== uid) {
        return jsonResp({ error: 'Нет прав на удаление подборки канала' }, 403);
      }
    } else if (existing.ownerType === 'community') {
      const comm = await storage.getDoc(`communities/${existing.ownerId}`);
      if (!comm || String(comm.ownerId || '') !== uid) {
        return jsonResp({ error: 'Нет прав на удаление подборки сообщества' }, 403);
      }
    }



    await storage.deleteDoc(`mender_highlights/${highlightId}`);
    return jsonResp({ ok: true, highlightId });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/gifts/send (Direct message gift: 7, 30, 90 days)
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/gifts/send') {
    const chatId = String(body.chatId || '').trim();
    const recipientId = String(body.recipientId || '').trim();
    const durationDays = Number(body.durationDays || 0);
    const note = String(body.note || '').trim().slice(0, 240);

    if (!/^[a-zA-Z0-9_-]{2,128}$/.test(chatId) || !/^[a-zA-Z0-9_-]{2,128}$/.test(recipientId)) {
      return jsonResp({ error: 'Укажите корректный диалог и получателя' }, 400);
    }
    if (recipientId === uid) {
      return jsonResp({ error: 'Нельзя подарить подписку самому себе' }, 400);
    }
    if (!VALID_GIFT_DAYS.has(durationDays)) {
      return jsonResp({ error: 'Доступные сроки подарка: 7, 30 или 90 дней' }, 400);
    }

    const chat = await storage.getDoc(`chats/${chatId}`);
    if (!chat || chat.type !== 'direct') {
      return jsonResp({ error: 'Подарки доступны только в личных сообщениях' }, 400);
    }
    const isParticipant =
      (String(chat.ownerId || '') === uid && String(chat.peerUserId || '') === recipientId) ||
      (String(chat.peerUserId || '') === uid && String(chat.ownerId || '') === recipientId);
    if (!isParticipant) {
      return jsonResp({ error: 'Вы не являетесь участником этого личного диалога' }, 403);
    }

    const [senderPub, recipientPub] = await Promise.all([
      storage.getDoc(`users/${uid}`),
      storage.getDoc(`users/${recipientId}`),
    ]);
    const senderName = String(senderPub?.displayName || body.senderName || 'Пользователь').slice(0, 80);
    const senderAvatar = String(senderPub?.avatarUrl || '').slice(0, 2000);
    const recipientName = String(recipientPub?.displayName || 'Получатель').slice(0, 80);

    const giftId = generateServerId('gift');
    const messageId = generateServerId('msg_gift');
    const giftDoc = {
      giftId,
      chatId,
      messageId,
      senderId: uid,
      senderName,
      recipientId,
      recipientName,
      durationDays,
      status: 'pending',
      note,
      createdAtMs: nowMs,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    const msgContent = `⭐ Подарок Mender+ на ${durationDays} дн.${note ? `\n«${note}»` : ''}`;
    const msgDoc = {
      messageId,
      chatId,
      senderId: uid,
      senderName,
      senderAvatar,
      recipientId,
      chatVisibility: String(chat.visibility || 'private'),
      type: 'text',
      content: msgContent,
      mediaUrl: '',
      duration: 0,
      status: 'sent',
      likesCount: 0,
      giftId,
      giftDays: durationDays,
      giftRecipientId: recipientId,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    await Promise.all([
      storage.setDoc(`mender_plus_gifts/${giftId}`, giftDoc),
      storage.setDoc(`chats/${chatId}/messages/${messageId}`, msgDoc),
      storage.setDoc(
        `chats/${chatId}`,
        {
          lastMessageText: `⭐ Подарок Mender+ (${durationDays} дн.)`,
          lastMessageType: 'text',
          lastMessageSenderId: uid,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['lastMessageText', 'lastMessageType', 'lastMessageSenderId', 'updatedAt']
      ),
    ]);

    return jsonResp({
      ok: true,
      gift: giftDoc,
      message: { ...msgDoc, createdAt: { seconds: Math.floor(nowMs / 1000) } },
    });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/gifts/claim
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/gifts/claim') {
    const giftId = String(body.giftId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(giftId)) {
      return jsonResp({ error: 'Некорректный идентификатор подарка' }, 400);
    }
    const gift = await storage.getDoc(`mender_plus_gifts/${giftId}`);
    if (!gift) {
      return jsonResp({ error: 'Подарок не найден' }, 404);
    }
    if (String(gift.recipientId || '') !== uid) {
      return jsonResp({ error: 'Этот подарок предназначен другому пользователю' }, 403);
    }
    if (gift.status !== 'pending') {
      return jsonResp({ error: 'Подарок уже был активирован или отменён' }, 409);
    }

    const days = Number(gift.durationDays || 7);
    await storage.setDoc(
      `mender_plus_gifts/${giftId}`,
      {
        status: 'claimed',
        claimedAtMs: nowMs,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      },
      ['status', 'claimedAtMs', 'updatedAt']
    );

    const updatedStatus = await grantMenderPlusDays(
      storage,
      uid,
      VALID_GIFT_DAYS.has(days) ? days : 7,
      'gift',
      undefined,
      nowMs
    );

    return jsonResp({
      ok: true,
      gift: { ...gift, status: 'claimed', claimedAtMs: nowMs },
      status: updatedStatus,
    });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/giveaways/create (Group or Channel Admin/Owner)
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/giveaways/create') {
    const chatId = String(body.chatId || '').trim();
    const winnersCount = Math.round(Number(body.winnersCount || 1));
    const durationDays = Number(body.durationDays || 30);
    const endsInMinutes = Math.max(1, Math.min(43200, Math.round(Number(body.endsInMinutes || 1440))));

    if (!/^[a-zA-Z0-9_-]{2,128}$/.test(chatId)) {
      return jsonResp({ error: 'Некорректный идентификатор чата' }, 400);
    }
    if (winnersCount < 1 || winnersCount > 50) {
      return jsonResp({ error: 'Количество победителей должно быть от 1 до 50' }, 400);
    }
    if (!VALID_GIFT_DAYS.has(durationDays)) {
      return jsonResp({ error: 'Срок подписки в розыгрыше: 7, 30 или 90 дней' }, 400);
    }

    const chat = await storage.getDoc(`chats/${chatId}`);
    if (!chat || (chat.type !== 'group' && chat.type !== 'channel')) {
      return jsonResp({ error: 'Розыгрыши доступны только в группах и каналах' }, 400);
    }
    const memberDoc = await storage.getDoc(`chats/${chatId}/members/${uid}`);
    const isAdminOrOwner =
      String(chat.ownerId || '') === uid ||
      ['owner', 'admin'].includes(String(memberDoc?.role || ''));
    if (!isAdminOrOwner) {
      return jsonResp(
        { error: 'Создавать розыгрыши могут только владелец и администраторы' },
        403
      );
    }

    const creatorPub = await storage.getDoc(`users/${uid}`);
    const creatorName = String(creatorPub?.displayName || body.creatorName || 'Администратор').slice(0, 80);
    const creatorAvatar = String(creatorPub?.avatarUrl || '').slice(0, 2000);
    const giveawayId = generateServerId('gw');
    const messageId = generateServerId('msg_gw');

    const giveawayDoc = {
      giveawayId,
      chatId,
      chatType: chat.type === 'channel' ? 'channel' : 'group',
      chatName: String(chat.name || 'Чат').slice(0, 100),
      creatorId: uid,
      creatorName,
      durationDays,
      winnersCount,
      participantIds: [],
      winnerIds: [],
      winnerNames: {},
      status: 'active',
      messageId,
      endsAtMs: nowMs + endsInMinutes * 60 * 1000,
      createdAtMs: nowMs,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    const msgDoc = {
      messageId,
      chatId,
      senderId: uid,
      senderName: creatorName,
      senderAvatar: creatorAvatar,
      recipientId: chatId,
      chatVisibility: String(chat.visibility || 'public'),
      type: 'text',
      content: `🎁 Розыгрыш Mender+ (${winnersCount} побед. · ${durationDays} дн.)`,
      mediaUrl: '',
      duration: 0,
      status: 'sent',
      likesCount: 0,
      giveawayId,
      giveawayWinnersCount: winnersCount,
      giveawayDays: durationDays,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    await Promise.all([
      storage.setDoc(`mender_plus_giveaways/${giveawayId}`, giveawayDoc),
      storage.setDoc(`chats/${chatId}/messages/${messageId}`, msgDoc),
      storage.setDoc(
        `chats/${chatId}`,
        {
          lastMessageText: `🎁 Розыгрыш Mender+ (${winnersCount} по ${durationDays} дн.)`,
          lastMessageType: 'text',
          lastMessageSenderId: uid,
          updatedAt: SERVER_TIMESTAMP_SENTINEL,
        },
        ['lastMessageText', 'lastMessageType', 'lastMessageSenderId', 'updatedAt']
      ),
    ]);

    return jsonResp({
      ok: true,
      giveaway: giveawayDoc,
      message: { ...msgDoc, createdAt: { seconds: Math.floor(nowMs / 1000) } },
    });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/giveaways/join
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/giveaways/join') {
    const giveawayId = String(body.giveawayId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(giveawayId)) {
      return jsonResp({ error: 'Некорректный идентификатор розыгрыша' }, 400);
    }
    const gw = await storage.getDoc(`mender_plus_giveaways/${giveawayId}`);
    if (!gw) {
      return jsonResp({ error: 'Розыгрыш не найден' }, 404);
    }
    if (gw.status !== 'active') {
      return jsonResp({ error: 'Розыгрыш уже завершён' }, 409);
    }

    const chat = await storage.getDoc(`chats/${gw.chatId}`);
    const memberDoc = await storage.getDoc(`chats/${gw.chatId}/members/${uid}`);
    const canJoin =
      Boolean(memberDoc) ||
      String(chat?.ownerId || '') === uid ||
      String(chat?.visibility || '') === 'public';
    if (!canJoin) {
      return jsonResp({ error: 'Вы должны состоять в группе или канале для участия' }, 403);
    }

    const participants = Array.isArray(gw.participantIds) ? gw.participantIds.map(String) : [];
    if (!participants.includes(uid)) {
      if (participants.length >= 2000) {
        return jsonResp({ error: 'Достигнут лимит участников розыгрыша' }, 409);
      }
      participants.push(uid);
      await storage.setDoc(
        `mender_plus_giveaways/${giveawayId}`,
        { participantIds: participants, updatedAt: SERVER_TIMESTAMP_SENTINEL },
        ['participantIds', 'updatedAt']
      );
    }

    return jsonResp({
      ok: true,
      giveaway: { ...gw, participantIds: participants },
    });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/giveaways/draw (Server CSPRNG fair winner selection)
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/giveaways/draw') {
    const giveawayId = String(body.giveawayId || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(giveawayId)) {
      return jsonResp({ error: 'Некорректный идентификатор розыгрыша' }, 400);
    }
    const gw = await storage.getDoc(`mender_plus_giveaways/${giveawayId}`);
    if (!gw) {
      return jsonResp({ error: 'Розыгрыш не найден' }, 404);
    }
    if (gw.status !== 'active') {
      return jsonResp({ error: 'Итоги этого розыгрыша уже подведены', giveaway: gw }, 409);
    }

    const chat = await storage.getDoc(`chats/${gw.chatId}`);
    const memberDoc = await storage.getDoc(`chats/${gw.chatId}/members/${uid}`);
    const isAdminOrOwner =
      String(gw.creatorId || '') === uid ||
      String(chat?.ownerId || '') === uid ||
      ['owner', 'admin'].includes(String(memberDoc?.role || ''));
    if (!isAdminOrOwner) {
      return jsonResp({ error: 'Подвести итоги может только владелец или администратор' }, 403);
    }

    const participants = Array.from(
      new Set((Array.isArray(gw.participantIds) ? gw.participantIds : []).map(String).filter(Boolean))
    );
    const countToPick = Math.min(Number(gw.winnersCount || 1), participants.length);

    // Fisher-Yates shuffle using CSPRNG crypto.getRandomValues
    const pool = [...participants];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = secureRandomInt(i + 1);
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    const winnerIds = pool.slice(0, countToPick);
    const winnerNames: Record<string, string> = {};
    const durationDays = Number(gw.durationDays || 30);

    for (const wUid of winnerIds) {
      const wPub = await storage.getDoc(`users/${wUid}`);
      winnerNames[wUid] = String(wPub?.displayName || wPub?.username || wUid).slice(0, 80);
      await grantMenderPlusDays(storage, wUid, durationDays, 'giveaway', undefined, nowMs);
    }

    const completedGw = {
      ...gw,
      winnerIds,
      winnerNames,
      status: 'completed',
      drawnAtMs: nowMs,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };

    await storage.setDoc(
      `mender_plus_giveaways/${giveawayId}`,
      {
        winnerIds,
        winnerNames,
        status: 'completed',
        drawnAtMs: nowMs,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      },
      ['winnerIds', 'winnerNames', 'status', 'drawnAtMs', 'updatedAt']
    );

    const winnersSummary =
      winnerIds.length > 0
        ? winnerIds.map(id => winnerNames[id] || id).join(', ')
        : 'участников не было';
    const resultMsgId = generateServerId('msg_gwr');
    const creatorPub = await storage.getDoc(`users/${uid}`);
    const resultMsgDoc = {
      messageId: resultMsgId,
      chatId: gw.chatId,
      senderId: uid,
      senderName: String(creatorPub?.displayName || gw.creatorName || 'Администратор').slice(0, 80),
      senderAvatar: String(creatorPub?.avatarUrl || '').slice(0, 2000),
      recipientId: gw.chatId,
      chatVisibility: String(chat?.visibility || 'public'),
      type: 'text',
      content: `🎉 Итоги розыгрыша Mender+ (${durationDays} дн.):\nПобедители (${winnerIds.length}): ${winnersSummary}`,
      mediaUrl: '',
      duration: 0,
      status: 'sent',
      likesCount: 0,
      giveawayId,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    };
    await storage.setDoc(`chats/${gw.chatId}/messages/${resultMsgId}`, resultMsgDoc);

    return jsonResp({
      ok: true,
      giveaway: completedGw,
      message: { ...resultMsgDoc, createdAt: { seconds: Math.floor(nowMs / 1000) } },
    });
  }

  // -----------------------------------------------------------------------
  // POST /api/mender-plus/billing/checkout (Real Stripe / YooKassa session)
  // -----------------------------------------------------------------------
  if (pathname === '/api/mender-plus/billing/checkout') {
    const provider = String(body.provider || (billing.yookassaConfigured ? 'yookassa' : 'stripe')).trim();
    const planDays = Number(body.planDays || 90);
    const plan = PLAN_PRICES_RUB[planDays];
    if (!plan) {
      return jsonResp({ error: 'Выберите тариф: 3, 6 или 12 месяцев (90, 180 или 365 дней)' }, 400);
    }

    if (provider === 'stripe' && !billing.stripeConfigured) {
      return jsonResp(
        {
          configured: false,
          provider: 'stripe',
          error:
            'Оплата через Stripe не подключена: задайте STRIPE_SECRET_KEY и STRIPE_WEBHOOK_SECRET в переменных окружения сервера.',
        },
        503
      );
    }
    if (provider === 'yookassa' && !billing.yookassaConfigured) {
      return jsonResp(
        {
          configured: false,
          provider: 'yookassa',
          error:
            'Оплата через ЮKassa не подключена: задайте YOOKASSA_SHOP_ID и YOOKASSA_SECRET_KEY в переменных окружения сервера.',
        },
        503
      );
    }
    if (provider !== 'stripe' && provider !== 'yookassa') {
      return jsonResp({ error: 'Поддерживаются только провайдеры stripe и yookassa' }, 400);
    }

    const paymentId = generateServerId('pay');
    const returnUrl =
      String(env.MENDER_PLUS_PUBLIC_URL || '').trim() ||
      `${url.protocol}//${url.host}/?mender_plus_payment=${paymentId}`;

    if (provider === 'stripe') {
      const form = new URLSearchParams();
      form.set('mode', 'payment');
      form.set('success_url', `${returnUrl}&status=success`);
      form.set('cancel_url', `${returnUrl}&status=cancel`);
      form.set('line_items[0][price_data][currency]', 'usd');
      form.set('line_items[0][price_data][product_data][name]', plan.title);
      form.set('line_items[0][price_data][unit_amount]', String(plan.usdCents));
      form.set('line_items[0][quantity]', '1');
      form.set('metadata[paymentId]', paymentId);
      form.set('metadata[uid]', uid);
      form.set('metadata[planDays]', String(planDays));

      const stripeRes = await fetchFn('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.STRIPE_SECRET_KEY!.trim()}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
      const stripeData = (await stripeRes.json()) as Record<string, any>;
      if (!stripeRes.ok || !stripeData.url) {
        return jsonResp(
          { error: stripeData?.error?.message || 'Ошибка создания сессии оплаты Stripe' },
          502
        );
      }

      await storage.setDoc(`mender_plus_payments/${paymentId}`, {
        paymentId,
        uid,
        provider: 'stripe',
        externalSessionId: String(stripeData.id || ''),
        planDays,
        amountMinor: plan.usdCents,
        currency: 'USD',
        status: 'pending',
        kind: 'subscription',
        createdAtMs: nowMs,
        createdAt: SERVER_TIMESTAMP_SENTINEL,
        updatedAt: SERVER_TIMESTAMP_SENTINEL,
      });

      return jsonResp({
        ok: true,
        configured: true,
        provider: 'stripe',
        paymentId,
        checkoutUrl: String(stripeData.url),
      });
    }

    // YooKassa API v3 real checkout creation
    const yooRes = await fetchFn('https://api.yookassa.ru/v3/payments', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${env.YOOKASSA_SHOP_ID!.trim()}:${env.YOOKASSA_SECRET_KEY!.trim()}`)}`,
        'Content-Type': 'application/json',
        'Idempotence-Key': paymentId,
      },
      body: JSON.stringify({
        amount: {
          value: plan.rub.toFixed(2),
          currency: 'RUB',
        },
        confirmation: {
          type: 'redirect',
          return_url: returnUrl,
        },
        capture: true,
        description: plan.title,
        metadata: {
          paymentId,
          uid,
          planDays: String(planDays),
        },
      }),
    });
    const yooData = (await yooRes.json()) as Record<string, any>;
    const confirmationUrl = yooData?.confirmation?.confirmation_url;
    if (!yooRes.ok || !confirmationUrl) {
      return jsonResp(
        { error: yooData?.description || 'Ошибка создания платежа ЮKassa' },
        502
      );
    }

    await storage.setDoc(`mender_plus_payments/${paymentId}`, {
      paymentId,
      uid,
      provider: 'yookassa',
      externalSessionId: String(yooData.id || ''),
      planDays,
      amountMinor: plan.rub * 100,
      currency: 'RUB',
      status: 'pending',
      kind: 'subscription',
      createdAtMs: nowMs,
      createdAt: SERVER_TIMESTAMP_SENTINEL,
      updatedAt: SERVER_TIMESTAMP_SENTINEL,
    });

    return jsonResp({
      ok: true,
      configured: true,
      provider: 'yookassa',
      paymentId,
      checkoutUrl: String(confirmationUrl),
    });
  }

  return jsonResp({ error: 'Неизвестный маршрут Mender+' }, 404);
}
