import { auth, db } from '../firebase';
import { doc, getDocFromServer, setDoc, updateDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { resolveApiUrl } from './api';
import { isLocalModeEnabled } from './appMode';

export type BackendTransportMode = 'firebase' | 'server_failover';

export interface RelayBatchOp {
  op: 'set' | 'update' | 'delete';
  path: string;
  data?: Record<string, any>;
}

const FAILOVER_LATENCY_MS = 9000;
const HEALTH_PROBE_INTERVAL_MS = 15000;
const RELAY_QUEUE_STORAGE_KEY = 'mender_relay_pending_ops_v1';

const PREFER_RELAY_STORAGE_KEY = 'mender_prefer_relay_v1';

let preferServerFailover =
  typeof localStorage !== 'undefined' &&
  (() => {
    try {
      return localStorage.getItem(PREFER_RELAY_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  })();

let currentMode: BackendTransportMode = preferServerFailover ? 'server_failover' : 'firebase';
let slowStreak = 0;
let consecutiveFailures = 0;
let probeTimer: number | null = null;
const modeListeners = new Set<(mode: BackendTransportMode) => void>();

function notifyModeListeners() {
  modeListeners.forEach(cb => {
    try {
      cb(currentMode);
    } catch {
      // ignore
    }
  });
}

export function getBackendMode(): BackendTransportMode {
  return currentMode;
}

export function subscribeBackendMode(cb: (mode: BackendTransportMode) => void): () => void {
  modeListeners.add(cb);
  return () => {
    modeListeners.delete(cb);
  };
}

function loadPendingRelayOps(): RelayBatchOp[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RELAY_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function savePendingRelayOps(ops: RelayBatchOp[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (ops.length === 0) {
      localStorage.removeItem(RELAY_QUEUE_STORAGE_KEY);
    } else {
      localStorage.setItem(RELAY_QUEUE_STORAGE_KEY, JSON.stringify(ops.slice(-200)));
    }
  } catch {
    // ignore
  }
}

function enqueuePendingRelayOps(ops: RelayBatchOp[]): void {
  if (ops.length === 0) return;
  const existing = loadPendingRelayOps();
  const byPath = new Map<string, RelayBatchOp>();
  existing.forEach(o => byPath.set(`${o.op}:${o.path}`, o));
  ops.forEach(o => byPath.set(`${o.op}:${o.path}`, o));
  savePendingRelayOps(Array.from(byPath.values()));
}

function scheduleRecoveryProbe() {
  if (typeof window === 'undefined') return;
  if (probeTimer !== null) return;
  probeTimer = window.setInterval(() => {
    void probeFirebaseHealth();
  }, HEALTH_PROBE_INTERVAL_MS);
}

function stopRecoveryProbe() {
  if (typeof window === 'undefined') return;
  if (probeTimer !== null) {
    window.clearInterval(probeTimer);
    probeTimer = null;
  }
}

function switchToServerFailover() {
  if (currentMode !== 'server_failover') {
    currentMode = 'server_failover';
    notifyModeListeners();
  }
  scheduleRecoveryProbe();
}

function switchToFirebase() {
  if (preferServerFailover) return;
  slowStreak = 0;
  consecutiveFailures = 0;
  if (currentMode !== 'firebase') {
    currentMode = 'firebase';
    notifyModeListeners();
  }
  stopRecoveryProbe();
  void flushRelayOpsToFirebase();
}

export function setPreferServerFailover(enabled: boolean): BackendTransportMode {
  preferServerFailover = Boolean(enabled);
  if (typeof localStorage !== 'undefined') {
    try {
      if (preferServerFailover) {
        localStorage.setItem(PREFER_RELAY_STORAGE_KEY, '1');
      } else {
        localStorage.removeItem(PREFER_RELAY_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }
  if (preferServerFailover) {
    currentMode = 'server_failover';
    notifyModeListeners();
  } else {
    slowStreak = 0;
    consecutiveFailures = 0;
    currentMode = 'firebase';
    stopRecoveryProbe();
    notifyModeListeners();
    void flushRelayOpsToFirebase();
  }
  return currentMode;
}

export function markFirebaseLatency(durationMs: number): void {
  if (durationMs > FAILOVER_LATENCY_MS) {
    slowStreak += 1;
    if (slowStreak >= 3) {
      switchToServerFailover();
    }
  } else {
    slowStreak = 0;
    consecutiveFailures = 0;
    if (currentMode === 'server_failover' && !preferServerFailover) {
      switchToFirebase();
    }
  }
}

export function isFirebaseDegradedError(err: unknown): boolean {
  const code = String((err as any)?.code || '').toLowerCase();
  const msg = String((err as any)?.message || err || '').toLowerCase();
  return (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('resource-exhausted') ||
    code.includes('aborted') ||
    code.includes('internal') ||
    msg.includes('unavailable') ||
    msg.includes('deadline') ||
    msg.includes('resource-exhausted') ||
    msg.includes('network_timeout') ||
    msg.includes('timeout') ||
    msg.includes('client is offline')
  );
}

export function markFirebaseFailure(err?: unknown): void {
  if (err && !isFirebaseDegradedError(err)) return;
  consecutiveFailures += 1;
  if (consecutiveFailures >= 2) {
    switchToServerFailover();
  }
}

export async function getBearerAuthHeader(preferredUid?: string): Promise<Record<string, string>> {
  try {
    const user = auth.currentUser;
    if (user) {
      const token = await user.getIdToken();
      if (token) return { Authorization: `Bearer ${token}` };
    }
  } catch {
    // fallback to relay sync token below
  }

  if (typeof localStorage !== 'undefined') {
    try {
      const uid =
        preferredUid ||
        localStorage.getItem('mender_relay_local_uid_v1') ||
        '';
      if (uid) {
        const tok = localStorage.getItem(`mender_relay_sync_token_${uid}`);
        if (tok) {
          return { Authorization: `Bearer relay.${tok}` };
        }
      }
      for (let i = 0; i < localStorage.length; i += 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith('mender_relay_sync_token_')) {
          const tok = localStorage.getItem(k);
          if (tok) return { Authorization: `Bearer relay.${tok}` };
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  return {};
}

function normalizeServerDocForReplay(data: Record<string, any> | undefined): Record<string, any> {
  if (!data) return {};
  const copy: Record<string, any> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === '__SERVER_TIMESTAMP__') {
      copy[k] = serverTimestamp();
    } else if (v !== undefined) {
      copy[k] = v;
    }
  }
  return copy;
}

export async function flushRelayOpsToFirebase(): Promise<void> {
  if (isLocalModeEnabled()) return;
  if (!auth.currentUser) return;
  const ops = loadPendingRelayOps();
  if (ops.length === 0) return;

  const remaining: RelayBatchOp[] = [];
  for (const op of ops) {
    try {
      const segments = op.path.split('/').filter(Boolean);
      if (segments.length < 2 || segments.length % 2 !== 0) continue;
      const ref = doc(db, ...(segments as [string, string, ...string[]]));
      if (op.op === 'delete') {
        await deleteDoc(ref);
      } else if (op.op === 'update') {
        await updateDoc(ref, normalizeServerDocForReplay(op.data)).catch(async () => {
          await setDoc(ref, normalizeServerDocForReplay(op.data), { merge: true });
        });
      } else {
        await setDoc(ref, normalizeServerDocForReplay(op.data), { merge: true });
      }
    } catch (err) {
      if (isFirebaseDegradedError(err)) {
        remaining.push(op);
      }
    }
  }
  savePendingRelayOps(remaining);
}

export async function probeFirebaseHealth(): Promise<boolean> {
  if (isLocalModeEnabled()) return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  const start = performance.now();
  const currentUid = auth.currentUser?.uid;
  const probeRef = currentUid
    ? doc(db, 'users', currentUid)
    : doc(db, 'community_categories', 'business');
  try {
    await Promise.race([
      getDocFromServer(probeRef),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('probe_timeout')), 5000)),
    ]);
    const elapsed = performance.now() - start;
    if (elapsed <= FAILOVER_LATENCY_MS) {
      switchToFirebase();
      return true;
    }
    return false;
  } catch (err) {
    const elapsed = performance.now() - start;
    if (!currentUid && !isFirebaseDegradedError(err) && elapsed <= FAILOVER_LATENCY_MS) {
      switchToFirebase();
      return true;
    }
    return false;
  }
}

export async function relayWriteBatch(ops: RelayBatchOp[]): Promise<boolean> {
  if (ops.length === 0) return true;
  enqueuePendingRelayOps(ops);
  if (isLocalModeEnabled()) return false;

  const authHeaders = await getBearerAuthHeader();
  if (!authHeaders.Authorization) return false;

  try {
    const res = await fetch(resolveApiUrl('/api/relay/batch'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ ops }),
      signal: AbortSignal.timeout(4500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function relayReadCollection<T = Record<string, any>>(
  collectionPath: string,
  maxItems = 100
): Promise<T[]> {
  if (isLocalModeEnabled()) return [];
  const authHeaders = await getBearerAuthHeader();
  if (!authHeaders.Authorization) return [];

  try {
    const res = await fetch(resolveApiUrl('/api/relay/read'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ collectionPath, limit: maxItems }),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as { docs?: T[] } | null;
    return Array.isArray(data?.docs) ? data!.docs : [];
  } catch {
    return [];
  }
}

export async function runFirebaseWithFastFailover<T>(
  firebaseOp: () => Promise<T>,
  failoverOps?: RelayBatchOp[],
  timeoutMs = 10000
): Promise<{ via: 'firebase' | 'server_failover'; result?: T }> {
  if (currentMode === 'server_failover' && failoverOps && failoverOps.length > 0) {
    const ok = await relayWriteBatch(failoverOps);
    if (ok) return { via: 'server_failover' };
  }

  const start = performance.now();
  try {
    const result = await Promise.race([
      firebaseOp(),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network_timeout')), timeoutMs)),
    ]);
    markFirebaseLatency(performance.now() - start);
    return { via: 'firebase', result };
  } catch (err) {
    if (isFirebaseDegradedError(err) && failoverOps && failoverOps.length > 0) {
      markFirebaseFailure(err);
      const ok = await relayWriteBatch(failoverOps);
      if (ok) {
        return { via: 'server_failover' };
      }
    }
    throw err;
  }
}
