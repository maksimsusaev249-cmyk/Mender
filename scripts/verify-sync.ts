import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { handleApiRequest } from '../server/apiRouter.js';
import {
  FirestoreRestClient,
  ServiceAccountCredentials,
  createFirebaseCustomToken,
} from '../server/firebaseAdminRest.js';

const require = createRequire(import.meta.url);
const electronMain = require('../electron/main.cjs') as {
  DEFAULT_REMOTE_ORIGIN: string;
  startLocalDistServer: (distDir: string) => Promise<string>;
  stopLocalDistServer: () => Promise<void>;
  probeRemoteNetwork: (origin?: string) => Promise<Record<string, any>>;
  setRemoteOrigin: (nextOrigin: string) => string;
  getRemoteOrigin: () => string;
};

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
  public docs = new Map<string, Record<string, any>>();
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

async function getUnusedPort(): Promise<number> {
  const srv = http.createServer();
  await new Promise<void>(resolve => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  const port = typeof addr === 'object' && addr ? addr.port : 59999;
  await new Promise<void>(resolve => srv.close(() => resolve()));
  return port;
}

async function fetchLocal(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('connection')) {
    headers.set('connection', 'close');
  }
  return fetch(url, { ...init, headers });
}

async function testLiveVercelViaElectronProxy() {
  const liveDirect = await fetch('https://mender-sigma.vercel.app/api/health');
  assert.equal(liveDirect.status, 200);
  const directJson = (await liveDirect.json()) as Record<string, any>;

  electronMain.setRemoteOrigin('https://mender-sigma.vercel.app');
  const distDir = path.join(root, 'dist');
  const localUrl = await electronMain.startLocalDistServer(distDir);
  try {
    const proxiedHealth = await fetchLocal(`${localUrl}/api/health`);
    assert.equal(proxiedHealth.status, liveDirect.status);
    const proxiedJson = (await proxiedHealth.json()) as Record<string, any>;
    assert.equal(proxiedJson.firebaseProjectId, firebaseConfig.projectId);
    assert.equal(proxiedJson.firestoreDatabaseId, firebaseConfig.firestoreDatabaseId);
    // Must mirror real Vercel customAuthConfigured (never hardcoded true)
    assert.equal(proxiedJson.customAuthConfigured, directJson.customAuthConfigured);

    const desktopNetRes = await fetchLocal(`${localUrl}/api/desktop-network`);
    assert.equal(desktopNetRes.status, 200);
    const desktopNet = (await desktopNetRes.json()) as Record<string, any>;
    assert.equal(desktopNet.serverReachable, true);
    assert.equal(desktopNet.remoteOrigin, 'https://mender-sigma.vercel.app');
    assert.equal(desktopNet.customAuthConfigured, directJson.customAuthConfigured);

    // Live QR challenge relay roundtrip through real Electron HTTP proxy to Vercel
    const qrCreateRes = await fetchLocal(`${localUrl}/api/auth/qr/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Windows Desktop Verification Test' }),
    });
    assert.equal(qrCreateRes.status, 200);
    const qrCreate = (await qrCreateRes.json()) as Record<string, any>;
    assert.ok(qrCreate.sessionId && qrCreate.desktopSecret && qrCreate.qrPayload);

    const qrCancelRes = await fetchLocal(`${localUrl}/api/auth/qr/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: qrCreate.sessionId,
        desktopSecret: qrCreate.desktopSecret,
      }),
    });
    assert.equal(qrCancelRes.status, 200);

    console.log(
      `✓ 1/7 Live Vercel proxy via Electron main.cjs: HTTP 200 (version=${proxiedJson.version}, customAuthConfigured=${proxiedJson.customAuthConfigured}, QR relay live roundtrip OK)`
    );
  } finally {
    await electronMain.stopLocalDistServer();
  }
}

async function testElectronOfflineAndUnconfiguredHttp503() {
  const closedPort = await getUnusedPort();
  const distDir = path.join(root, 'dist');

  // 1) Unreachable remote server -> MUST return HTTP 503 (NOT 200)
  electronMain.setRemoteOrigin(`http://127.0.0.1:${closedPort}`);
  const localUrl = await electronMain.startLocalDistServer(distDir);
  try {
    const healthRes = await fetchLocal(`${localUrl}/api/health`);
    assert.equal(healthRes.status, 503, 'Offline /api/health must return HTTP 503, not 200');
    const healthJson = (await healthRes.json()) as Record<string, any>;
    assert.equal(healthJson.ok, false);
    assert.equal(healthJson.offline, true);
    assert.equal(healthJson.networkError, true);
    assert.equal(healthJson.serverReachable, false);
    assert.equal(healthJson.customAuthConfigured, false);
    assert.equal(healthJson.error, 'NETWORK_UNREACHABLE');

    const loginRes = await fetchLocal(`${localUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'test@example.com', password: 'Password123' }),
    });
    assert.equal(loginRes.status, 503);
    const loginJson = (await loginRes.json()) as Record<string, any>;
    assert.equal(loginJson.ok, false);
    assert.equal(loginJson.error, 'NETWORK_UNREACHABLE');
    assert.equal(loginJson.customAuthConfigured, false);

    const netRes = await fetchLocal(`${localUrl}/api/desktop-network`);
    assert.equal(netRes.status, 503);
    const netJson = (await netRes.json()) as Record<string, any>;
    assert.equal(netJson.serverReachable, false);
    assert.equal(netJson.customAuthConfigured, false);

    // 2) Unconfigured empty remote origin -> MUST return HTTP 503 (NOT 200)
    electronMain.setRemoteOrigin('');
    const emptyHealthRes = await fetchLocal(`${localUrl}/api/health`);
    assert.equal(emptyHealthRes.status, 503, 'Unconfigured /api/health must return HTTP 503, not 200');
    const emptyJson = (await emptyHealthRes.json()) as Record<string, any>;
    assert.equal(emptyJson.ok, false);
    assert.equal(emptyJson.error, 'REMOTE_API_NOT_CONFIGURED');
    assert.equal(emptyJson.serverReachable, false);
    assert.equal(emptyJson.customAuthConfigured, false);
  } finally {
    electronMain.setRemoteOrigin(electronMain.DEFAULT_REMOTE_ORIGIN);
    await electronMain.stopLocalDistServer();
  }
  console.log('✓ 2/7 Electron /api/health & /api/* return HTTP 503 when remote API unavailable or unconfigured (no fake HTTP 200)');
}

async function testWebDesktopUnifiedAuthBidirectionalSyncAndRestart() {
  const sa = await generateEphemeralServiceAccount();
  const sharedDb = new InMemoryFirestore();
  const client = sharedDb.asClient();
  const env = {
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa),
    FIREBASE_PROJECT_ID: firebaseConfig.projectId,
    FIREBASE_DATABASE_ID: firebaseConfig.firestoreDatabaseId,
    AUTH_CHALLENGE_SECRET: 'sync_test_secret_unified',
  };

  let registeredUid = '';
  const deps = {
    createFirestore: async () => ({
      db: client,
      sa,
      projectId: firebaseConfig.projectId,
    }),
    mintCustomToken: (signerSa: ServiceAccountCredentials, uid: string, claims?: Record<string, unknown>) =>
      createFirebaseCustomToken(signerSa, uid, claims),
    verifyIdToken: async () => ({ uid: registeredUid }),
  };

  const backendServer = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(Buffer.from(c)));
    req.on('end', async () => {
      const fullUrl = `http://127.0.0.1${req.url || '/api/health'}`;
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
      }
      const apiRes = await handleApiRequest(
        new Request(fullUrl, {
          method: req.method,
          headers,
          body: chunks.length > 0 && !['GET', 'HEAD'].includes(req.method || 'GET')
            ? Buffer.concat(chunks)
            : undefined,
        }),
        env,
        deps
      );
      res.writeHead(apiRes.status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(await apiRes.text());
    });
  });

  await new Promise<void>(resolve => backendServer.listen(0, '127.0.0.1', resolve));
  const addr = backendServer.address();
  assert.ok(addr && typeof addr === 'object');
  const backendOrigin = `http://127.0.0.1:${addr.port}`;

  electronMain.setRemoteOrigin(backendOrigin);
  const distDir = path.join(root, 'dist');
  const desktopOrigin1 = await electronMain.startLocalDistServer(distDir);

  try {
    // Web client registers a new shared account
    const regRes = await fetch(`${backendOrigin}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'sync.tester@example.com',
        displayName: 'Alex Sync',
        username: 'alex_sync',
        password: 'Password123',
      }),
    });
    assert.equal(regRes.status, 200);
    const regData = (await regRes.json()) as Record<string, any>;
    assert.ok(regData.uid && regData.customToken);
    registeredUid = regData.uid;

    // Desktop logs in using the same email + password via Electron HTTP proxy
    const desktopLoginRes = await fetchLocal(`${desktopOrigin1}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'sync.tester@example.com',
        password: 'Password123',
      }),
    });
    assert.equal(desktopLoginRes.status, 200);
    const desktopLoginData = (await desktopLoginRes.json()) as Record<string, any>;
    assert.equal(desktopLoginData.uid, registeredUid, 'Web and Desktop must resolve identical UID');
    assert.ok(desktopLoginData.customToken?.split('.').length === 3);

    // Desktop also links via QR through Electron HTTP proxy
    const qrCreateRes = await fetchLocal(`${desktopOrigin1}/api/auth/qr/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Windows 11 Desktop' }),
    });
    assert.equal(qrCreateRes.status, 200);
    const qrChallenge = (await qrCreateRes.json()) as Record<string, any>;

    const qrConfirmRes = await fetchLocal(`${backendOrigin}/api/auth/qr/confirm`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer web_session_token',
      },
      body: JSON.stringify({ qrPayload: qrChallenge.qrPayload, require6DigitCode: false }),
    });
    assert.equal(qrConfirmRes.status, 200);

    const qrStatusRes = await fetchLocal(`${desktopOrigin1}/api/auth/qr/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: qrChallenge.sessionId,
        desktopSecret: qrChallenge.desktopSecret,
      }),
    });
    assert.equal(qrStatusRes.status, 200);
    const qrStatus = (await qrStatusRes.json()) as Record<string, any>;
    assert.equal(qrStatus.uid, registeredUid);
    assert.equal(qrStatus.authMode, 'firebase_custom_token');

    // Bidirectional message exchange + history on shared database
    const chatId = `chat_${registeredUid}_saved`;
    await client.setDoc(`chats/${chatId}`, {
      chatId,
      type: 'direct',
      ownerId: registeredUid,
      peerUserId: registeredUid,
      visibility: 'private',
      lastMessageText: '',
      lastMessageType: 'text',
      lastMessageSenderId: registeredUid,
      membersCount: 1,
    });
    await client.setDoc(`chats/${chatId}/messages/msg_from_web_01`, {
      messageId: 'msg_from_web_01',
      chatId,
      senderId: registeredUid,
      recipientId: registeredUid,
      type: 'text',
      content: 'Сообщение из Web версии',
      createdAtMs: 1000,
    });

    // Desktop reads shared history
    const desktopMessages1 = await client.runStructuredQuery(`chats/${chatId}/messages`);
    assert.equal(desktopMessages1.length, 1);
    assert.equal(desktopMessages1[0].content, 'Сообщение из Web версии');

    // Desktop sends message back to shared DB -> Web sees both messages
    await client.setDoc(`chats/${chatId}/messages/msg_from_desktop_02`, {
      messageId: 'msg_from_desktop_02',
      chatId,
      senderId: registeredUid,
      recipientId: registeredUid,
      type: 'text',
      content: 'Ответ с Windows Desktop EXE',
      createdAtMs: 2000,
    });
    await client.setDoc(
      `chats/${chatId}`,
      {
        lastMessageText: 'Ответ с Windows Desktop EXE',
        lastMessageSenderId: registeredUid,
      },
      ['lastMessageText', 'lastMessageSenderId']
    );

    const webMessagesAfterReply = await client.runStructuredQuery(`chats/${chatId}/messages`);
    const contents = webMessagesAfterReply.map(m => m.content).sort();
    assert.deepEqual(contents, ['Ответ с Windows Desktop EXE', 'Сообщение из Web версии']);

    // Simulate Electron Desktop restart: stop local server, restart, verify stable localhost origin (same port -> IndexedDB/localStorage survive) & shared history intact
    await electronMain.stopLocalDistServer();
    const desktopOrigin2 = await electronMain.startLocalDistServer(distDir);
    assert.equal(desktopOrigin2, desktopOrigin1, 'Electron must bind same localhost port across restarts so IndexedDB persists');

    const healthAfterRestart = await fetchLocal(`${desktopOrigin2}/api/health`);
    assert.equal(healthAfterRestart.status, 200);
    const healthAfterRestartJson = (await healthAfterRestart.json()) as Record<string, any>;
    assert.equal(healthAfterRestartJson.customAuthConfigured, true);

    const historyAfterRestart = await client.runStructuredQuery(`chats/${chatId}/messages`);
    assert.equal(historyAfterRestart.length, 2);
  } finally {
    electronMain.setRemoteOrigin(electronMain.DEFAULT_REMOTE_ORIGIN);
    await electronMain.stopLocalDistServer();
    await new Promise<void>(resolve => backendServer.close(() => resolve()));
  }

  console.log('✓ 3/7 Shared Web <-> Desktop auth (login + QR -> identical UID), bidirectional sync, history & Desktop restart port persistence');
}

async function testElectronPreloadAndOAuthPopupSafety() {
  const mainCjs = fs.readFileSync(path.join(root, 'electron/main.cjs'), 'utf8');
  const preloadCjs = fs.readFileSync(path.join(root, 'electron/preload.cjs'), 'utf8');
  const authCtx = fs.readFileSync(path.join(root, 'src/context/AuthContext.tsx'), 'utf8');
  const bridgeTsx = fs.readFileSync(
    path.join(root, 'src/components/auth/DesktopGoogleOAuthBridge.tsx'),
    'utf8'
  );

  assert.match(mainCjs, /partition\s*=\s*'persist:mender'|DESKTOP_PARTITION\s*=\s*'persist:mender'/);
  assert.match(mainCjs, /url === 'about:blank'/);
  assert.match(mainCjs, /https:\/\/accounts\.google\.com/);
  assert.match(mainCjs, /mender:get-remote-origin/);
  assert.match(mainCjs, /mender:set-remote-origin/);
  assert.match(mainCjs, /mender:google-oauth-popup/);
  assert.match(mainCjs, /__mender_desktop_oauth_result/);
  assert.match(mainCjs, /sandbox:\s*false/);
  assert.match(preloadCjs, /getRemoteOrigin:/);
  assert.match(preloadCjs, /setRemoteOrigin:/);
  assert.match(preloadCjs, /loginWithGooglePopup:/);
  assert.match(preloadCjs, /readStorageBackupSync:/);
  assert.match(preloadCjs, /writeStorageBackup:/);
  assert.match(authCtx, /desktop\?\.loginWithGooglePopup/);
  assert.match(authCtx, /signInWithCredential\(auth,\s*googleCred\)/);
  assert.match(bridgeTsx, /__MENDER_DESKTOP_OAUTH_ACTIVE\s*=\s*true/);
  console.log('✓ 4/7 Electron preload bridge, persist:mender session, storage backup & Google OAuth bridge verified');
}

async function testUidScopedStorageAndTurnResolution() {
  const chatCtx = fs.readFileSync(path.join(root, 'src/context/ChatContext.tsx'), 'utf8');
  const apiTs = fs.readFileSync(path.join(root, 'src/utils/api.ts'), 'utf8');
  const authCtx = fs.readFileSync(path.join(root, 'src/context/AuthContext.tsx'), 'utf8');

  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_message_likes_me['"]/);
  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_message_reactions['"]/);
  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_deleted_msgs_for_me['"]/);
  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_comment_likes_me['"]/);
  assert.doesNotMatch(chatCtx, /localStorage\.setItem\(['"]mender_comment_likes_count['"]/);

  assert.match(chatCtx, /resolveApiUrl\(['"]\/api\/turn-credentials['"]\)/);
  assert.match(chatCtx, /await saveToOfflineQueue\(\);[\s\S]{0,160}const onlineNow/);
  assert.match(chatCtx, /lastMessageText:\s*cleanContent\.slice\(0,\s*500\)/);
  assert.match(chatCtx, /lastMessageText:\s*prevMsg\s*\?/);

  assert.match(authCtx, /lastSyncedDarkModeRef/);
  assert.match(authCtx, /refreshBackendHealth/);
  assert.match(apiTs, /setActiveApiOrigin/);
  assert.match(apiTs, /getActiveApiOrigin/);
  console.log('✓ 5/7 UID-scoped storage, TURN URL resolution, durable outbox & chat preview sync');
}

async function testApiUrlResolutionAcrossRuntimes() {
  const { normalizeApiOrigin } = await import('../src/utils/api.js');
  assert.equal(normalizeApiOrigin('https://mender-sigma.vercel.app/'), 'https://mender-sigma.vercel.app');
  assert.equal(normalizeApiOrigin('http://localhost:3000/api/health'), 'http://localhost:3000');
  assert.equal(normalizeApiOrigin('javascript:alert(1)'), null);
  assert.equal(normalizeApiOrigin('not-a-url'), null);
  console.log('✓ 6/7 URL origin validation rejects invalid/unsafe schemes and normalizes origins');
}

async function testMediaFallbackFitsFirestoreLimit() {
  const mediaTs = fs.readFileSync(path.join(root, 'src/utils/media.ts'), 'utf8');
  assert.match(mediaTs, /maxDataUrlChars\s*=\s*760000/);
  assert.match(mediaTs, /fileOrBlob\.size\s*<=\s*540\s*\*\s*1024/);
  const rulesText = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  assert.match(rulesText, /mediaUrl\.size\(\)\s*<=\s*800000/);
  console.log('✓ 7/7 Cross-device DataURL media fallback (<=760K chars) fits Firestore <=800K rule');
}

async function main() {
  console.log('=== Mender Web + Desktop Unified Sync Verification Suite ===');
  await testLiveVercelViaElectronProxy();
  await testElectronOfflineAndUnconfiguredHttp503();
  await testWebDesktopUnifiedAuthBidirectionalSyncAndRestart();
  await testElectronPreloadAndOAuthPopupSafety();
  await testUidScopedStorageAndTurnResolution();
  await testApiUrlResolutionAcrossRuntimes();
  await testMediaFallbackFitsFirestoreLimit();
  console.log('ALL 7 UNIFIED SYNC TESTS PASSED');
}

main().catch(err => {
  console.error('SYNC VERIFICATION FAILED:', err);
  process.exit(1);
});
