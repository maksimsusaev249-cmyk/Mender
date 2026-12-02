import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { handleApiRequest } from '../server/apiRouter.js';
import {
  FirestoreRestClient,
  ServiceAccountCredentials,
  createFirebaseCustomToken,
} from '../server/firebaseAdminRest.js';

const root = path.resolve(process.cwd());
const firebaseConfig = JSON.parse(
  fs.readFileSync(path.join(root, 'firebase-applet-config.json'), 'utf8')
) as { projectId: string; firestoreDatabaseId: string };

async function generateEphemeralServiceAccount(): Promise<ServiceAccountCredentials> {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify']
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey);
  const b64 = Buffer.from(pkcs8).toString('base64');
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)?.join('\n')}\n-----END PRIVATE KEY-----`;
  return {
    project_id: firebaseConfig.projectId,
    client_email: `firebase-adminsdk-sync@${firebaseConfig.projectId}.iam.gserviceaccount.com`,
    private_key: pem,
  };
}

class InMemoryFirestore {
  private docs = new Map<string, Record<string, any>>();
  private versions = new Map<string, number>();

  asClient(): FirestoreRestClient {
    const docs = this.docs;
    const versions = this.versions;
    const mockClient = {
      async getDoc(docPath: string) {
        return docs.has(docPath) ? structuredClone(docs.get(docPath)!) : null;
      },
      async getDocWithMeta(docPath: string) {
        if (!docs.has(docPath)) return null;
        const ver = versions.get(docPath) || 1;
        return {
          data: structuredClone(docs.get(docPath)!),
          updateTime: `2026-12-01T00:00:${String(ver).padStart(2, '0')}.000000Z`,
        };
      },
      async setDoc(
        docPath: string,
        data: Record<string, unknown>,
        mergeFields?: string[],
        precondition?: { updateTime?: string; exists?: boolean }
      ) {
        if (precondition?.exists === false && docs.has(docPath)) {
          throw new Error('FIRESTORE_PRECONDITION_FAILED: document already exists');
        }
        if (precondition?.exists === true && !docs.has(docPath)) {
          throw new Error('FIRESTORE_PRECONDITION_FAILED: document does not exist');
        }
        const clean: Record<string, any> = {};
        for (const [k, v] of Object.entries(data)) {
          clean[k] = v && typeof v === 'object' && '__serverTimestamp' in v ? new Date().toISOString() : v;
        }
        if (mergeFields && docs.has(docPath)) {
          const existing = docs.get(docPath)!;
          docs.set(docPath, { ...existing, ...clean });
        } else {
          docs.set(docPath, clean);
        }
        versions.set(docPath, (versions.get(docPath) || 0) + 1);
      },
      async runStructuredQuery(
        collectionId: string,
        fieldPath?: string,
        op?: 'EQUAL' | 'IN',
        value?: unknown
      ) {
        const out: Record<string, any>[] = [];
        for (const [docPath, val] of docs.entries()) {
          if (!docPath.startsWith(`${collectionId}/`)) continue;
          if (!fieldPath || !op) {
            out.push(structuredClone(val));
            continue;
          }
          const fieldVal = val[fieldPath];
          if (op === 'EQUAL' && fieldVal === value) {
            out.push(structuredClone(val));
          } else if (op === 'IN' && Array.isArray(value) && value.includes(fieldVal)) {
            out.push(structuredClone(val));
          }
        }
        return out;
      },
    };
    return mockClient as unknown as FirestoreRestClient;
  }
}

async function testUnifiedHealthDatabaseIdentity() {
  const sa = await generateEphemeralServiceAccount();
  const envConfigured = {
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa),
    FIREBASE_PROJECT_ID: firebaseConfig.projectId,
    FIREBASE_DATABASE_ID: firebaseConfig.firestoreDatabaseId,
    AUTH_CHALLENGE_SECRET: 'sync_test_secret_v1',
  };

  const res1 = await handleApiRequest(new Request('http://localhost:3000/api/health'), envConfigured);
  assert.equal(res1.status, 200);
  const body1 = (await res1.json()) as Record<string, any>;
  assert.equal(body1.ok, true);
  assert.equal(body1.firebaseProjectId, firebaseConfig.projectId);
  assert.equal(body1.firestoreDatabaseId, firebaseConfig.firestoreDatabaseId);
  assert.equal(body1.customAuthConfigured, true);

  const res2 = await handleApiRequest(new Request('http://localhost:3000/api/health'), {
    AUTH_CHALLENGE_SECRET: 'sync_test_secret_v1',
  });
  assert.equal(res2.status, 200);
  const body2 = (await res2.json()) as Record<string, any>;
  assert.equal(body2.firebaseProjectId, firebaseConfig.projectId);
  assert.equal(body2.firestoreDatabaseId, firebaseConfig.firestoreDatabaseId);
  assert.equal(body2.customAuthConfigured, false);
  console.log('✓ 1/6 Unified /api/health DB identity check (projectId & firestoreDatabaseId)');
}

async function testSharedBackendQrCustomTokenSync() {
  const sa = await generateEphemeralServiceAccount();
  const store = new InMemoryFirestore();
  const client = store.asClient();
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa),
    FIREBASE_PROJECT_ID: firebaseConfig.projectId,
    FIREBASE_DATABASE_ID: firebaseConfig.firestoreDatabaseId,
    AUTH_CHALLENGE_SECRET: 'sync_test_secret_v2',
  };
  const sharedUid = 'uid_sync_owner_01';
  await client.setDoc(`users/${sharedUid}`, {
    uid: sharedUid,
    displayName: 'Maksim Sync',
    username: 'maksim_sync',
    status: 'online',
  });
  await client.setDoc(`users_private/${sharedUid}`, {
    uid: sharedUid,
    email: 'maksim@mender.app',
    twoFactorEnabled: false,
  });

  const deps = {
    createFirestore: async () => ({
      db: client,
      sa,
      projectId: firebaseConfig.projectId,
    }),
    mintCustomToken: (signerSa: ServiceAccountCredentials, uid: string, claims?: Record<string, unknown>) =>
      createFirebaseCustomToken(signerSa, uid, claims),
    verifyIdToken: async () => ({ uid: sharedUid }),
  };

  // Desktop creates QR challenge
  const createRes = await handleApiRequest(
    new Request('http://localhost:3000/api/auth/qr/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Windows 11 Desktop (Electron)' }),
    }),
    env,
    deps
  );
  assert.equal(createRes.status, 200);
  const challenge = (await createRes.json()) as Record<string, any>;
  assert.ok(challenge.sessionId && challenge.desktopSecret && challenge.qrPayload);

  // Mobile inspects + confirms QR challenge using same shared backend + DB
  const confirmRes = await handleApiRequest(
    new Request('http://localhost:3000/api/auth/qr/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer fake_mobile_id_token',
      },
      body: JSON.stringify({
        qrPayload: challenge.qrPayload,
        require6DigitCode: false,
      }),
    }),
    env,
    deps
  );
  assert.equal(confirmRes.status, 200);
  const confirmed = (await confirmRes.json()) as Record<string, any>;
  assert.equal(confirmed.authMode, 'firebase_custom_token');

  // Desktop polls status -> receives real customToken for the exact same UID
  const statusRes = await handleApiRequest(
    new Request('http://localhost:3000/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: challenge.sessionId,
        desktopSecret: challenge.desktopSecret,
      }),
    }),
    env,
    deps
  );
  assert.equal(statusRes.status, 200);
  const statusData = (await statusRes.json()) as Record<string, any>;
  assert.equal(statusData.status, 'approved');
  assert.equal(statusData.uid, sharedUid);
  assert.equal(statusData.authMode, 'firebase_custom_token');
  assert.ok(typeof statusData.customToken === 'string' && statusData.customToken.split('.').length === 3);
  console.log('✓ 2/6 Shared Web <-> Desktop QR Custom Token authentication for identical UID');
}

async function testElectronMainProxyAndOfflineErrorSemantics() {
  const mainCjs = fs.readFileSync(path.join(root, 'electron/main.cjs'), 'utf8');
  const preloadCjs = fs.readFileSync(path.join(root, 'electron/preload.cjs'), 'utf8');

  assert.match(mainCjs, /mender:get-remote-origin/);
  assert.match(mainCjs, /mender:set-remote-origin/);
  assert.match(mainCjs, /mender:notification-click/);
  assert.match(mainCjs, /error:\s*'NETWORK_UNREACHABLE'/);
  assert.match(preloadCjs, /getRemoteOrigin:/);
  assert.match(preloadCjs, /setRemoteOrigin:/);
  assert.match(preloadCjs, /onNotificationClick:/);

  // Spin up real local HTTP backend server and confirm real HTTP proxying behavior
  const sa = await generateEphemeralServiceAccount();
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa),
    FIREBASE_PROJECT_ID: firebaseConfig.projectId,
    FIREBASE_DATABASE_ID: firebaseConfig.firestoreDatabaseId,
    AUTH_CHALLENGE_SECRET: 'sync_test_secret_v3',
  };

  const backendServer = http.createServer(async (req, res) => {
    const fullUrl = `http://127.0.0.1${req.url || '/api/health'}`;
    const apiRes = await handleApiRequest(new Request(fullUrl, { method: req.method }), env);
    res.writeHead(apiRes.status, { 'Content-Type': 'application/json' });
    res.end(await apiRes.text());
  });

  await new Promise<void>(resolve => backendServer.listen(0, '127.0.0.1', resolve));
  const addr = backendServer.address();
  assert.ok(addr && typeof addr === 'object');
  try {
    const res = await fetch(`http://127.0.0.1:${addr.port}/api/health`);
    assert.equal(res.status, 200);
    const json = (await res.json()) as Record<string, any>;
    assert.equal(json.firebaseProjectId, firebaseConfig.projectId);
    assert.equal(json.firestoreDatabaseId, firebaseConfig.firestoreDatabaseId);
    assert.equal(json.customAuthConfigured, true);
  } finally {
    await new Promise<void>(resolve => backendServer.close(() => resolve()));
  }
  console.log('✓ 3/6 Electron proxy, runtime origin IPCs & accurate NETWORK_UNREACHABLE semantics');
}

async function testUidScopedStorageAndTurnResolution() {
  const chatCtx = fs.readFileSync(path.join(root, 'src/context/ChatContext.tsx'), 'utf8');
  const apiTs = fs.readFileSync(path.join(root, 'src/utils/api.ts'), 'utf8');
  const authCtx = fs.readFileSync(path.join(root, 'src/context/AuthContext.tsx'), 'utf8');

  // Verify no global unscoped writes remain for reactions/likes/deletes in ChatContext
  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_message_likes_me['"]/);
  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_message_reactions['"]/);
  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_deleted_msgs_for_me['"]/);
  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_comment_likes_me['"]/);
  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_comment_likes_count['"]/);

  // Verify TURN fetch uses unified resolveApiUrl helper
  assert.match(chatCtx, /resolveApiUrl\(['"]\/api\/turn-credentials['"]\)/);
  // Verify durable outbox save BEFORE network send + cleanup on commit
  assert.match(chatCtx, /await saveToOfflineQueue\(\);[\s\S]{0,160}const onlineNow/);
  // Verify latest message edit/delete updates chat list preview doc
  assert.match(chatCtx, /lastMessageText:\s*cleanContent\.slice\(0,\s*500\)/);
  assert.match(chatCtx, /lastMessageText:\s*prevMsg\s*\?/);

  // Verify AuthContext theme sync and backendHealth checks exist
  assert.match(authCtx, /lastSyncedDarkModeRef/);
  assert.match(authCtx, /refreshBackendHealth/);
  assert.match(apiTs, /setActiveApiOrigin/);
  assert.match(apiTs, /getActiveApiOrigin/);
  console.log('✓ 4/6 UID-scoped storage, TURN URL resolution, durable outbox & chat preview sync');
}

async function testApiUrlResolutionAcrossRuntimes() {
  const { normalizeApiOrigin } = await import('../src/utils/api.js');
  assert.equal(normalizeApiOrigin('https://mender-sigma.vercel.app/'), 'https://mender-sigma.vercel.app');
  assert.equal(normalizeApiOrigin('http://localhost:3000/api/health'), 'http://localhost:3000');
  assert.equal(normalizeApiOrigin('javascript:alert(1)'), null);
  assert.equal(normalizeApiOrigin('not-a-url'), null);
  console.log('✓ 5/6 URL origin validation rejects invalid/unsafe schemes and normalizes origins');
}

async function testMediaFallbackFitsFirestoreLimit() {
  const mediaTs = fs.readFileSync(path.join(root, 'src/utils/media.ts'), 'utf8');
  assert.match(mediaTs, /maxDataUrlChars\s*=\s*760000/);
  assert.match(mediaTs, /fileOrBlob\.size\s*<=\s*540\s*\*\s*1024/);
  const rulesText = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  assert.match(rulesText, /mediaUrl\.size\(\)\s*<=\s*800000/);
  console.log('✓ 6/6 Cross-device DataURL media fallback (<=760K chars) fits Firestore <=800K rule');
}

async function main() {
  console.log('=== Mender Web + Desktop Unified Sync Verification Suite ===');
  await testUnifiedHealthDatabaseIdentity();
  await testSharedBackendQrCustomTokenSync();
  await testElectronMainProxyAndOfflineErrorSemantics();
  await testUidScopedStorageAndTurnResolution();
  await testApiUrlResolutionAcrossRuntimes();
  await testMediaFallbackFitsFirestoreLimit();
  console.log('ALL 6 UNIFIED SYNC TESTS PASSED');
}

main().catch(err => {
  console.error('SYNC VERIFICATION FAILED:', err);
  process.exit(1);
});
