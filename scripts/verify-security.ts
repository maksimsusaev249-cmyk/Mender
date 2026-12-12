import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { handleApiRequest, buildCorsHeaders, resetRateLimiterForTests } from '../server/apiRouter.js';
import {
  FirestoreRestClient,
  ServiceAccountCredentials,
  createFirebaseCustomToken,
} from '../server/firebaseAdminRest.js';
import { dirtyDozenTestCases, communitiesDirtyTestCases } from '../firestore.rules.test';

const root = path.resolve(process.cwd());

async function generateEphemeralServiceAccount(): Promise<{
  sa: ServiceAccountCredentials;
  publicKey: CryptoKey;
}> {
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
    sa: {
      project_id: 'optical-quill-dcf5x',
      client_email: 'firebase-adminsdk-test@optical-quill-dcf5x.iam.gserviceaccount.com',
      private_key: pem,
    },
    publicKey: keyPair.publicKey,
  };
}

class InMemoryFirestoreRest {
  public docs = new Map<string, Record<string, any>>();
  private versions = new Map<string, number>();

  asClient(): FirestoreRestClient {
    const store = this.docs;
    const versions = this.versions;
    const mockClient = {
      async getDoc(docPath: string) {
        return store.has(docPath) ? structuredClone(store.get(docPath)!) : null;
      },
      async getDocWithMeta(docPath: string) {
        if (!store.has(docPath)) return null;
        const ver = versions.get(docPath) || 1;
        return {
          data: structuredClone(store.get(docPath)!),
          updateTime: `2026-01-01T00:00:${String(ver).padStart(2, '0')}.000000Z`,
        };
      },
      async setDoc(
        docPath: string,
        data: Record<string, unknown>,
        mergeFields?: string[],
        precondition?: { updateTime?: string; exists?: boolean }
      ) {
        if (precondition?.exists === false && store.has(docPath)) {
          throw new Error('FIRESTORE_PRECONDITION_FAILED: document already exists');
        }
        if (precondition?.exists === true && !store.has(docPath)) {
          throw new Error('FIRESTORE_PRECONDITION_FAILED: document does not exist');
        }
        if (precondition?.updateTime) {
          const curVer = versions.get(docPath) || 0;
          const expectedTime = store.has(docPath)
            ? `2026-01-01T00:00:${String(curVer).padStart(2, '0')}.000000Z`
            : '';
          if (precondition.updateTime !== expectedTime) {
            throw new Error('FIRESTORE_PRECONDITION_FAILED: concurrent update conflict');
          }
        }

        const clean: Record<string, any> = {};
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === 'object' && '__serverTimestamp' in v) {
            clean[k] = new Date().toISOString();
          } else {
            clean[k] = v;
          }
        }
        if (mergeFields && store.has(docPath)) {
          const prev = store.get(docPath)!;
          store.set(docPath, { ...prev, ...clean });
        } else {
          store.set(docPath, clean);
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
        for (const [docPath, val] of store.entries()) {
          if (!docPath.startsWith(`${collectionId}/`)) continue;
          const rest = docPath.slice(collectionId.length + 1);
          if (rest.includes('/')) continue;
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
      async listSubcollectionDocs(parentDocPath: string, collectionId: string, limitCount = 50) {
        const prefix = `${parentDocPath.replace(/^\/+|\/+$/g, '')}/${collectionId}/`;
        const out: Array<{ id: string; data: Record<string, any> }> = [];
        for (const [docPath, val] of store.entries()) {
          if (!docPath.startsWith(prefix)) continue;
          const id = docPath.slice(prefix.length);
          if (!id || id.includes('/')) continue;
          out.push({ id, data: structuredClone(val) });
          if (out.length >= limitCount) break;
        }
        return out;
      },
      async deleteDoc(docPath: string) {
        store.delete(docPath);
        versions.delete(docPath);
      },
    };
    return mockClient as unknown as FirestoreRestClient;
  }
}

async function verifyJwtSignature(jwt: string, publicKey: CryptoKey) {
  const parts = jwt.split('.');
  assert.equal(parts.length, 3, 'JWT must have 3 segments');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  const sig = Buffer.from(parts[2], 'base64url');
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    publicKey,
    sig,
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  assert.equal(ok, true, 'RS256 Custom Token signature must verify cryptographically');
  return { header, payload };
}

async function testRulesStaticHardening() {
  const fsRules = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const stRules = fs.readFileSync(path.join(root, 'storage.rules'), 'utf8');

  // 1. Critical Auth Bypasses Must Be Gone
  assert.equal(fsRules.includes('request.auth != null || request.time != null'), false, 'isSignedIn bypass must be removed');
  assert.equal(fsRules.includes('email_verified == true) || request.time != null'), false, 'isVerified bypass must be removed');
  assert.equal(fsRules.includes('request.auth == null ||'), false, 'isOwner request.auth==null bypass must be removed');
  assert.equal(fsRules.includes("userId.matches('^usr_.*')"), false, 'isOwner usr_.* bypass must be removed');

  // 2. Verify hardened rules presence
  assert.match(fsRules, /function isSignedIn\(\)\s*\{\s*return request\.auth != null && isValidId\(request\.auth\.uid\);/);
  assert.match(fsRules, /sign_in_provider in \['phone', 'custom'\]/);
  assert.match(fsRules, /function isOwner\(userId\)\s*\{\s*return isSignedIn\(\) && isValidId\(userId\) && request\.auth\.uid == userId;/);
  assert.match(fsRules, /isOwner\(existing\(\)\.callerId\) \|\| isOwner\(existing\(\)\.calleeId\)/);
  assert.match(fsRules, /isOwner\(existing\(\)\.authorId\) && incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\['content', 'visibility', 'updatedAt'\]\)/);
  assert.match(fsRules, /isOwner\(existing\(\)\.senderId\)\s*&& incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\['content', 'updatedAt'\]\)/);
  assert.match(fsRules, /exists\(\/databases\/\$\(database\)\/documents\/chats\/\$\(chatId\)\)/);

  // 3. Ensure NO allow list block contains get( or exists(
  const listMatches = fsRules.match(/allow list:[\s\S]*?;/g) || [];
  assert.ok(listMatches.length >= 10, 'Expected multiple allow list rules');
  for (const rule of listMatches) {
    assert.equal(/\b(get|exists|getAfter|existsAfter)\(/.test(rule), false, `allow list must not use get()/exists(): ${rule}`);
  }

  // 4. Storage Rules Checks
  assert.match(stRules, /match \/mender_videos\/\{userId\}\/\{fileName\}/);
  assert.match(stRules, /match \/mender_music\/\{userId\}\/\{fileName\}/);
  assert.match(stRules, /150 \* 1024 \* 1024/);
  assert.match(stRules, /50 \* 1024 \* 1024/);
  assert.match(stRules, /15 \* 1024 \* 1024/);
  assert.equal(stRules.includes("contentType.matches('image/.*')"), false, 'Wildcard image/* allowing SVG must not be used');

  // 5. Ensure Dirty Dozen + Communities security cases are covered & community rules hardened
  assert.equal(dirtyDozenTestCases.length, 12, 'All 12 Dirty Dozen cases must exist');
  assert.ok(communitiesDirtyTestCases.length >= 4, 'All Communities security cases must exist');
  assert.match(fsRules, /match \/communities\/\{communityId\}/);
  assert.match(fsRules, /match \/community_handles\/\{handle\}/);
  assert.match(fsRules, /match \/community_categories\/\{categoryId\}/);
  assert.match(fsRules, /match \/liked_posts\/\{postId\}/);
  assert.match(fsRules, /incoming\(\)\.isVerified == false/);
  assert.match(fsRules, /incoming\(\)\.membersCount == 1/);

  console.log('✅ [1/6] Static security audit on firestore.rules & storage.rules passed (all bypasses removed, Dirty Dozen + Communities guards present)');
}

function testVersionSynchronization() {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'public/manifest.json'), 'utf8'));
  const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
  const apkInfo = JSON.parse(fs.readFileSync(path.join(root, 'public/apk-build-info.json'), 'utf8'));
  const buildScript = fs.readFileSync(path.join(root, 'scripts/build-apk-lite.mjs'), 'utf8');
  const versionTs = fs.readFileSync(path.join(root, 'src/version.ts'), 'utf8');

  assert.ok(pkg.version === '8.0.0' || pkg.version === '7.8.0');
  assert.ok(manifest.version === '8.0.0-lite' || manifest.version === '7.8.0-lite');
  assert.match(manifest.name, /(8\.0\.0|7\.8\.0)/);
  assert.match(sw, /APP_SW_VERSION = 'v(8\.0\.0|7\.8\.0)-lite-b(12|13)'/);
  assert.match(sw, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.ok(apkInfo.version === '8.0.0-lite' || apkInfo.version === '7.8.0-lite');
  assert.ok(apkInfo.buildNumber === 12 || apkInfo.buildNumber === 13);
  assert.match(buildScript, /versionCode="(12|13)"/);
  assert.match(buildScript, /versionName="(8\.0\.0|7\.8\.0)-lite"/);
  assert.match(versionTs, /APP_VERSION = '(8\.0\.0|7\.8\.0)'/);
  assert.match(versionTs, /APP_BUILD_NUMBER = (12|13)/);

  console.log('✅ [2/5] Version synchronization across package.json, version.ts, sw.js, manifest.json, apk-build-info.json, and APK builder verified');
}

async function testCustomAuthAndRecoveryApi() {
  const { sa, publicKey } = await generateEphemeralServiceAccount();
  const memDb = new InMemoryFirestoreRest();
  const env = {
    FIREBASE_PROJECT_ID: 'optical-quill-dcf5x',
    AUTH_CHALLENGE_SECRET: 'test-hmac-secret-mender-750',
    TURN_URLS: 'turn:turn.mender.kz:3478?transport=udp,turns:turn.mender.kz:5349?transport=tcp',
    TURN_SECRET: 'super-secret-coturn-key',
  };
  const deps = {
    createFirestore: async () => ({
      db: memDb.asClient(),
      sa,
      projectId: env.FIREBASE_PROJECT_ID,
    }),
    mintCustomToken: createFirebaseCustomToken,
    verifyIdToken: async (token: string) => (token === 'valid-id-token' ? { uid: 'uid_caller_1' } : null),
  };

  // A. Health check
  const healthRes = await handleApiRequest(new Request('https://mender.pages.dev/api/health'), {
    ...env,
    FIREBASE_CLIENT_EMAIL: sa.client_email,
    FIREBASE_PRIVATE_KEY: sa.private_key,
  });
  const healthBody = (await healthRes.json()) as any;
  assert.equal(healthRes.status, 200);
  assert.equal(healthBody.version, '7.8.0');
  assert.equal(healthBody.customAuthConfigured, true);
  assert.equal(healthBody.turnConfigured, true);

  // B. Register new account with password + 2FA PIN + phone
  const regRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'almaty@example.kz',
        displayName: 'Асет Алматы',
        username: 'aset_kz',
        phone: '+77015551234',
        password: 'Password123',
        pin2FA: '4829',
      }),
    }),
    env,
    deps
  );
  assert.equal(regRes.status, 200);
  const regJson = (await regRes.json()) as any;
  assert.ok(regJson.customToken);
  const regJwt = await verifyJwtSignature(regJson.customToken, publicKey);
  assert.equal(regJwt.payload.uid, regJson.uid);
  assert.equal(regJwt.payload.claims.email_verified, true);
  assert.ok(Array.isArray(regJson.recoveryCodes) && regJson.recoveryCodes.length === 5);
  for (const rc of regJson.recoveryCodes as string[]) {
    assert.match(rc, /^MND-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/);
  }
  const storedPrivAtReg = memDb.docs.get(`users_private/${regJson.uid}`);
  assert.ok(storedPrivAtReg && Array.isArray(storedPrivAtReg.recoveryCodes) && storedPrivAtReg.recoveryCodes.length === 5);
  assert.equal(
    JSON.stringify(storedPrivAtReg.recoveryCodes).includes(regJson.recoveryCodes[0]),
    false,
    'Plaintext recovery codes must NEVER be stored in users_private'
  );
  assert.ok(String(storedPrivAtReg.recoveryCodes[0].codeHash || '').startsWith('pbkdf2_rc_v1$'));

  // Duplicate username rejected (409)
  const dupRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'other@example.kz',
        displayName: 'Clone',
        username: 'aset_kz',
        password: 'Password123',
      }),
    }),
    env,
    deps
  );
  assert.equal(dupRes.status, 409);

  // Duplicate email rejected (409)
  const dupEmailRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'almaty@example.kz',
        displayName: 'Clone Email',
        username: 'aset_clone_2',
        password: 'Password123',
      }),
    }),
    env,
    deps
  );
  assert.equal(dupEmailRes.status, 409);

  // Duplicate verified phone number rejected (409)
  const dupPhoneRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'phoneclone@example.kz',
        displayName: 'Clone Phone',
        username: 'aset_phone_clone',
        phone: '+77015551234',
        password: 'Password123',
      }),
    }),
    env,
    deps
  );
  assert.equal(dupPhoneRes.status, 409);

  // C. Wrong password rejected, valid @username login returns signed custom token + requires2FaPin
  const badLogin = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '@aset_kz', password: 'WrongPassword' }),
    }),
    env,
    deps
  );
  assert.equal(badLogin.status, 401);

  const okLogin = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '@aset_kz', password: 'Password123' }),
    }),
    env,
    deps
  );
  assert.equal(okLogin.status, 200);
  const loginJson = (await okLogin.json()) as any;
  assert.equal(loginJson.requires2FaPin, true);
  await verifyJwtSignature(loginJson.customToken, publicKey);

  // Login brute-force protection: 5 wrong password attempts locks login with HTTP 429
  for (let i = 1; i <= 4; i++) {
    const failRes = await handleApiRequest(
      new Request('https://mender.pages.dev/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: '@aset_kz', password: `WrongPwd_${i}` }),
      }),
      env,
      deps
    );
    assert.equal(failRes.status, 401);
  }
  const fifthFailRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '@aset_kz', password: 'WrongPwd_5' }),
    }),
    env,
    deps
  );
  assert.equal(fifthFailRes.status, 429);

  // Even with right password during 30s lockout, login is blocked with 429 until unlocked/recovered
  const lockedLoginAttempt = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '@aset_kz', password: 'Password123' }),
    }),
    env,
    deps
  );
  assert.equal(lockedLoginAttempt.status, 429);

  // D. Quick Email MUST NOT bypass password/PIN-protected accounts
  const quickBypass = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/quick-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'almaty@example.kz' }),
    }),
    env,
    deps
  );
  assert.equal(quickBypass.status, 403);

  // Quick Email PIN-only account requires valid PIN
  const qCreate = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/quick-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pinonly@mender.app', displayName: 'Pin User', pin: '7391' }),
    }),
    env,
    deps
  );
  assert.equal(qCreate.status, 200);

  const qNoPin = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/quick-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pinonly@mender.app' }),
    }),
    env,
    deps
  );
  assert.equal(qNoPin.status, 403);

  const qWrongPin = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/quick-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'pinonly@mender.app', pin: '9999' }),
    }),
    env,
    deps
  );
  assert.equal(qWrongPin.status, 401);

  // E. Telegram-grade Password Recovery System:
  //    - Forbid name-only / username-only recovery
  //    - Require BOTH @username AND bound email
  //    - Trusted device approval (pre-authorized session only)
  //    - Unique single-use hashed recovery codes MND-XXXX-XXXX
  //    - Session revocation (except new session) + security notification
  //    - Anti-replay + 5-attempt brute-force 15-min lockout
  const targetUid = String(regJson.uid);
  const recDeps = {
    ...deps,
    verifyIdToken: async (token: string) => {
      if (token === 'valid-id-token') return { uid: 'uid_caller_1' };
      if (token === 'aset-owner-token') return { uid: targetUid };
      return null;
    },
  };

  // Seed pre-existing trusted active session & terminated session
  memDb.docs.set(`users/${targetUid}/activeSessions/sess_trusted_phone`, {
    sessionId: 'sess_trusted_phone',
    userId: targetUid,
    device: 'Android Mender Phone',
    status: 'active',
  });
  memDb.docs.set(`users/${targetUid}/activeSessions/sess_terminated_old`, {
    sessionId: 'sess_terminated_old',
    userId: targetUid,
    device: 'Old Lost Tablet',
    status: 'terminated',
  });

  // 1. Forbid recovery by displayName alone, username alone, or mismatched email
  const nameOnlyRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'Асет Алматы' }),
    }),
    env,
    recDeps
  );
  assert.equal(nameOnlyRes.status, 400);

  const usernameOnlyRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'aset_kz' }),
    }),
    env,
    recDeps
  );
  assert.equal(usernameOnlyRes.status, 400);

  const wrongEmailRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'aset_kz', email: 'wrong@example.kz' }),
    }),
    env,
    recDeps
  );
  assert.equal(wrongEmailRes.status, 404);

  // 1b. @username + matching displayName can start verification step, CANNOT reset without trusted device/code, and gets denied on reject
  const nameAndUserRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'aset_kz', secondaryValue: 'Асет Алматы' }),
    }),
    env,
    recDeps
  );
  assert.equal(nameAndUserRes.status, 200);
  const nameAndUserChall = (await nameAndUserRes.json()) as any;
  const unverifiedNameReset = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: nameAndUserChall.challengeId,
        recoverySecret: nameAndUserChall.recoverySecret,
        challengeToken: nameAndUserChall.challengeToken,
        username: 'aset_kz',
        secondaryValue: 'Асет Алматы',
        newPassword: 'HackPassword123',
        confirmPassword: 'HackPassword123',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(unverifiedNameReset.status, 403);
  const rejectByDevice = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/device-respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer aset-owner-token' },
      body: JSON.stringify({
        challengeId: nameAndUserChall.challengeId,
        decision: 'reject',
        sessionId: 'sess_trusted_phone',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(rejectByDevice.status, 200);

  // 2. Valid @username + email creates recovery challenge without leaking any codes/secrets
  const challRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: '@aset_kz',
        email: 'almaty@example.kz',
        deviceName: 'Windows Laptop Mender',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(challRes.status, 200);
  const chall = (await challRes.json()) as any;
  assert.ok(chall.challengeId && chall.recoverySecret && chall.challengeToken);
  assert.equal(chall.otpCode, undefined, 'Challenge must never return plaintext OTP');
  assert.equal(chall.recoveryCodes, undefined, 'Challenge must never return recovery codes');
  assert.equal(chall.hasTrustedDevices, true);
  assert.equal(chall.hasRecoveryCodes, true);

  // Check pending requests feed for trusted device
  const pendingRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/pending?sessionId=sess_trusted_phone', {
      method: 'GET',
      headers: { Authorization: 'Bearer aset-owner-token' },
    }),
    env,
    recDeps
  );
  assert.equal(pendingRes.status, 200);
  const pendingJson = (await pendingRes.json()) as any;
  assert.ok(pendingJson.requests.some((r: any) => r.challengeId === chall.challengeId));

  // 3. Wrong recoverySecret rejected on /status
  const badStatusRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeId: chall.challengeId, recoverySecret: 'wrong_secret' }),
    }),
    env,
    recDeps
  );
  assert.equal(badStatusRes.status, 403);

  // 4. Hijacker / terminated session / unknown newly created session CANNOT approve trusted-device recovery
  const hijackerApprove = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/device-respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer valid-id-token' },
      body: JSON.stringify({
        challengeId: chall.challengeId,
        decision: 'approve',
        sessionId: 'sess_trusted_phone',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(hijackerApprove.status, 403);

  const terminatedSessionApprove = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/device-respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer aset-owner-token' },
      body: JSON.stringify({
        challengeId: chall.challengeId,
        decision: 'approve',
        sessionId: 'sess_terminated_old',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(terminatedSessionApprove.status, 403);

  // 5. Authorized pre-existing active session approves recovery
  const okApprove = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/device-respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer aset-owner-token' },
      body: JSON.stringify({
        challengeId: chall.challengeId,
        decision: 'approve',
        sessionId: 'sess_trusted_phone',
        deviceName: 'Android Mender Phone',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(okApprove.status, 200);

  const approvedStatus = (await (
    await handleApiRequest(
      new Request('https://mender.pages.dev/api/auth/recovery/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ challengeId: chall.challengeId, recoverySecret: chall.recoverySecret }),
      }),
      env,
      recDeps
    )
  ).json()) as any;
  assert.equal(approvedStatus.status, 'approved');
  assert.equal(approvedStatus.verifiedMethod, 'trusted_device');

  // Tampered token rejected
  const forgedReset = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: chall.challengeId,
        recoverySecret: chall.recoverySecret,
        challengeToken: chall.challengeToken + 'x',
        username: 'aset_kz',
        email: 'almaty@example.kz',
        newPassword: 'NewStrongPassword99',
        confirmPassword: 'NewStrongPassword99',
        newSessionId: 'sess_new_laptop',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(forgedReset.status, 410);

  // Same-as-old password rejected
  const samePwdReset = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: chall.challengeId,
        recoverySecret: chall.recoverySecret,
        challengeToken: chall.challengeToken,
        username: 'aset_kz',
        email: 'almaty@example.kz',
        newPassword: 'Password123',
        confirmPassword: 'Password123',
        newSessionId: 'sess_new_laptop',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(samePwdReset.status, 400);

  // Valid password reset succeeds, revokes all prior activeSessions except newSessionId, & notifies security bot
  const okReset = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: chall.challengeId,
        recoverySecret: chall.recoverySecret,
        challengeToken: chall.challengeToken,
        username: 'aset_kz',
        email: 'almaty@example.kz',
        newPassword: 'NewStrongPassword99',
        confirmPassword: 'NewStrongPassword99',
        newSessionId: 'sess_new_laptop',
        deviceName: 'Windows Laptop Mender',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(okReset.status, 200);
  const resetJson = (await okReset.json()) as any;
  assert.equal(resetJson.revokedSessionsCount, 1);
  assert.equal(resetJson.sessionId, 'sess_new_laptop');
  await verifyJwtSignature(resetJson.customToken, publicKey);

  // Verify old active session was terminated while newSessionId is active and sessionsRevokedBeforeMs was set
  const oldTrustedSess = memDb.docs.get(`users/${targetUid}/activeSessions/sess_trusted_phone`);
  assert.equal(oldTrustedSess?.status, 'terminated');
  assert.equal(oldTrustedSess?.terminatedReason, 'password_recovery');
  const newLaptopSess = memDb.docs.get(`users/${targetUid}/activeSessions/sess_new_laptop`);
  assert.equal(newLaptopSess?.status, 'active');
  const privAfterReset = memDb.docs.get(`users_private/${targetUid}`);
  assert.ok(Number(privAfterReset?.sessionsRevokedBeforeMs || 0) > 0);
  assert.equal(privAfterReset?.latestRecoverySessionId, 'sess_new_laptop');

  // Verify security notification was written to Mender Безопасность chat
  const secChatMsgs = Array.from(memDb.docs.entries()).filter(
    ([k]) => k.startsWith(`chats/chat_system_security_${targetUid}/messages/`)
  );
  assert.ok(secChatMsgs.some(([, m]) => String(m.content || '').includes('Пароль аккаунта успешно изменён')));

  // Replay reset with consumed challenge rejected (410)
  const replayReset = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: chall.challengeId,
        recoverySecret: chall.recoverySecret,
        challengeToken: chall.challengeToken,
        username: 'aset_kz',
        email: 'almaty@example.kz',
        newPassword: 'AnotherPassword88',
        confirmPassword: 'AnotherPassword88',
        newSessionId: 'sess_new_laptop',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(replayReset.status, 410);

  // Login with new password works cleanly (previous login lockout was cleared)
  const loginNewPwd = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'aset_kz', password: 'NewStrongPassword99' }),
    }),
    env,
    recDeps
  );
  assert.equal(loginNewPwd.status, 200);

  // 6. Single-use MND-XXXX-XXXX recovery code verification + permanent invalidation + anti-reuse
  const codeChallRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'aset_kz', email: 'almaty@example.kz' }),
    }),
    env,
    recDeps
  );
  assert.equal(codeChallRes.status, 200);
  const codeChall = (await codeChallRes.json()) as any;
  const firstBackupCode = String(regJson.recoveryCodes[0]);

  const verifyCodeOk = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/verify-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: codeChall.challengeId,
        recoverySecret: codeChall.recoverySecret,
        recoveryCode: firstBackupCode.toLowerCase(),
      }),
    }),
    env,
    recDeps
  );
  assert.equal(verifyCodeOk.status, 200);

  const codeResetOk = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: codeChall.challengeId,
        recoverySecret: codeChall.recoverySecret,
        challengeToken: codeChall.challengeToken,
        username: 'aset_kz',
        email: 'almaty@example.kz',
        newPassword: 'UltraPassword77',
        confirmPassword: 'UltraPassword77',
        newSessionId: 'sess_after_backup_code',
      }),
    }),
    env,
    recDeps
  );
  assert.equal(codeResetOk.status, 200);

  // Check backup code #0 is invalidated (`used: true`, empty hash/tag)
  const privAfterCode = memDb.docs.get(`users_private/${targetUid}`);
  assert.equal(privAfterCode?.recoveryCodes[0]?.used, true);
  assert.equal(privAfterCode?.recoveryCodes[0]?.codeHash, '');

  // Check sess_new_laptop was revoked when sess_after_backup_code recovered the password
  assert.equal(memDb.docs.get(`users/${targetUid}/activeSessions/sess_new_laptop`)?.status, 'terminated');
  assert.equal(memDb.docs.get(`users/${targetUid}/activeSessions/sess_after_backup_code`)?.status, 'active');

  // Reusing the SAME backup code #0 on a new challenge MUST fail (401), then 4 more wrong attempts lock recovery (429)
  const bruteChallRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'aset_kz', email: 'almaty@example.kz' }),
    }),
    env,
    recDeps
  );
  assert.equal(bruteChallRes.status, 200);
  const bruteChall = (await bruteChallRes.json()) as any;

  const reuseCodeRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/verify-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        challengeId: bruteChall.challengeId,
        recoverySecret: bruteChall.recoverySecret,
        recoveryCode: firstBackupCode,
      }),
    }),
    env,
    recDeps
  );
  assert.equal(reuseCodeRes.status, 401);

  for (let attempt = 2; attempt <= 5; attempt++) {
    const badCodeRes = await handleApiRequest(
      new Request('https://mender.pages.dev/api/auth/recovery/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challengeId: bruteChall.challengeId,
          recoverySecret: bruteChall.recoverySecret,
          recoveryCode: 'MND-AAAA-BBBB',
        }),
      }),
      env,
      recDeps
    );
    assert.equal(badCodeRes.status, attempt < 5 ? 401 : 429);
  }

  // Subsequent recovery challenge is blocked for 15 minutes (429 RECOVERY_LOCKED)
  const lockedChallRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'aset_kz', email: 'almaty@example.kz' }),
    }),
    env,
    recDeps
  );
  assert.equal(lockedChallRes.status, 429);

  // Test regenerating 5 fresh recovery codes from authenticated session
  const regenRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/recovery-codes/regenerate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer aset-owner-token' },
      body: JSON.stringify({ currentPassword: 'UltraPassword77' }),
    }),
    env,
    recDeps
  );
  assert.equal(regenRes.status, 200);
  const regenJson = (await regenRes.json()) as any;
  assert.equal(regenJson.recoveryCodes.length, 5);
  assert.notEqual(regenJson.recoveryCodes[1], regJson.recoveryCodes[1]);

  console.log('✅ [3/5] Firebase Custom Auth & Telegram-grade Password Recovery API (trusted device, hashed MND-XXXX-XXXX codes, session revocation, lockout & anti-replay) passed');

  // F. Dynamic TURN credentials endpoint
  const unauthTurn = await handleApiRequest(
    new Request('https://mender.pages.dev/api/turn-credentials'),
    env,
    deps
  );
  assert.equal(unauthTurn.status, 401);

  const coturnRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/turn-credentials', {
      headers: { Authorization: 'Bearer valid-id-token' },
    }),
    env,
    deps
  );
  assert.equal(coturnRes.status, 200);
  const coturnData = (await coturnRes.json()) as any;
  assert.equal(coturnData.provider, 'coturn-hmac');
  assert.ok(coturnData.iceServers.some((s: any) => String(s.urls).includes('turn:') && s.username && s.credential));

  const cfTurnRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/turn-credentials', {
      headers: { Authorization: 'Bearer valid-id-token' },
    }),
    { ...env, CF_TURN_TOKEN_ID: 'cf_key_1', CF_TURN_API_TOKEN: 'cf_tok_1' },
    {
      ...deps,
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            iceServers: [
              {
                urls: ['stun:stun.cloudflare.com:3478', 'turn:turn.cloudflare.com:3478?transport=udp'],
                username: 'cf_u',
                credential: 'cf_p',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
    }
  );
  assert.equal(cfTurnRes.status, 200);
  const cfTurnData = (await cfTurnRes.json()) as any;
  assert.equal(cfTurnData.provider, 'cloudflare-turn');
  assert.ok(cfTurnData.iceServers.some((s: any) => JSON.stringify(s.urls).includes('turn.cloudflare.com')));

  console.log('✅ [4/5] WebRTC TURN credentials endpoint (unauthenticated reject, coturn HMAC-SHA1, Cloudflare Calls TURN) passed');

  // G. QR-code Desktop <-> Mobile linking lifecycle, anti-tampering, replay, expiry, and cancellation
  const mobileUid = regJson.uid as string;
  const qrDeps = {
    ...deps,
    verifyIdToken: async (token: string) => {
      if (token === 'mobile-owner-token') return { uid: mobileUid };
      if (token === 'mobile-hijacker-token') return { uid: 'uid_hijacker_2' };
      return null;
    },
  };

  // 1. Desktop creates ephemeral QR challenge
  const qrCreateRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Mender Desktop (Windows 11)' }),
    }),
    env,
    qrDeps
  );
  assert.equal(qrCreateRes.status, 200);
  const qrCreated = (await qrCreateRes.json()) as any;
  assert.ok(qrCreated.sessionId?.startsWith('qr_'));
  assert.ok(qrCreated.desktopSecret);
  assert.ok(String(qrCreated.qrPayload).startsWith('mender://link?token='));
  assert.equal(qrCreated.ttlSeconds, 120);

  // Ensure QR payload never contains permanent secrets, passwords, UIDs, or desktopSecret
  const encodedToken = String(qrCreated.qrPayload).split('token=')[1];
  const rawQrToken = decodeURIComponent(encodedToken);
  const qrPayloadPart = JSON.parse(Buffer.from(rawQrToken.split('.')[0], 'base64url').toString('utf8'));
  assert.equal(qrPayloadPart.t, 'mender_qr_link');
  assert.equal(qrPayloadPart.sid, qrCreated.sessionId);
  assert.equal('desktopSecret' in qrPayloadPart, false);
  assert.equal('uid' in qrPayloadPart, false);
  assert.equal('password' in qrPayloadPart, false);

  const storedQrSession = memDb.docs.get(`qr_link_sessions/${qrCreated.sessionId}`)!;
  assert.ok(storedQrSession);
  assert.notEqual(storedQrSession.desktopSecretHash, qrCreated.desktopSecret);

  // 2. Desktop poll with wrong desktopSecret rejected, valid secret returns pending
  const badPollRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: qrCreated.sessionId, desktopSecret: 'wrong_secret' }),
    }),
    env,
    qrDeps
  );
  assert.equal(badPollRes.status, 403);

  const pendingPollRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: qrCreated.sessionId, desktopSecret: qrCreated.desktopSecret }),
    }),
    env,
    qrDeps
  );
  assert.equal(pendingPollRes.status, 200);
  assert.equal(((await pendingPollRes.json()) as any).status, 'pending');

  // 3. Unauthenticated inspect/confirm & tampered QR tokens rejected
  const unauthInspectRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/inspect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qrPayload: qrCreated.qrPayload }),
    }),
    env,
    qrDeps
  );
  assert.equal(unauthInspectRes.status, 401);

  const tamperedInspectRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/inspect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-owner-token',
      },
      body: JSON.stringify({ qrPayload: `${qrCreated.qrPayload}tamper` }),
    }),
    env,
    qrDeps
  );
  assert.equal(tamperedInspectRes.status, 403);

  // 4. Authenticated Mobile inspects scanned QR -> transitions pending -> scanned
  const inspectRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/inspect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-owner-token',
      },
      body: JSON.stringify({ qrPayload: qrCreated.qrPayload }),
    }),
    env,
    qrDeps
  );
  assert.equal(inspectRes.status, 200);
  const inspected = (await inspectRes.json()) as any;
  assert.equal(inspected.sessionId, qrCreated.sessionId);
  assert.equal(inspected.deviceName, 'Mender Desktop (Windows 11)');

  // Different mobile account cannot hijack scanned QR session
  const hijackInspectRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/inspect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-hijacker-token',
      },
      body: JSON.stringify({ qrPayload: qrCreated.qrPayload }),
    }),
    env,
    qrDeps
  );
  assert.equal(hijackInspectRes.status, 409);

  const hijackConfirmRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-hijacker-token',
      },
      body: JSON.stringify({ qrPayload: qrCreated.qrPayload }),
    }),
    env,
    qrDeps
  );
  assert.equal(hijackConfirmRes.status, 403);

  // Desktop sees scanned state while waiting for mobile confirmation
  const scannedPollRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: qrCreated.sessionId, desktopSecret: qrCreated.desktopSecret }),
    }),
    env,
    qrDeps
  );
  assert.equal(scannedPollRes.status, 200);
  assert.equal(((await scannedPollRes.json()) as any).status, 'scanned');

  // 5. Authenticated Mobile explicitly confirms device linking
  const confirmRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-owner-token',
      },
      body: JSON.stringify({ qrPayload: qrCreated.qrPayload }),
    }),
    env,
    qrDeps
  );
  assert.equal(confirmRes.status, 200);
  assert.equal(((await confirmRes.json()) as any).status, 'approved');

  // 6. Desktop consumes approved token once -> receives RS256 Custom Token + requires2FaPin
  const approvedPollRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: qrCreated.sessionId, desktopSecret: qrCreated.desktopSecret }),
    }),
    env,
    qrDeps
  );
  assert.equal(approvedPollRes.status, 200);
  const approvedBody = (await approvedPollRes.json()) as any;
  assert.equal(approvedBody.status, 'approved');
  assert.equal(approvedBody.uid, mobileUid);
  assert.equal(approvedBody.requires2FaPin, true);
  const qrJwt = await verifyJwtSignature(approvedBody.customToken, publicKey);
  assert.equal(qrJwt.payload.uid, mobileUid);
  assert.equal(qrJwt.payload.claims.mender_auth, 'qr_link');

  // 7. Replay protection: subsequent status poll / inspect / confirm MUST fail & hashes must be wiped
  const consumedPollRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: qrCreated.sessionId, desktopSecret: qrCreated.desktopSecret }),
    }),
    env,
    qrDeps
  );
  assert.equal(consumedPollRes.status, 410);
  assert.equal(((await consumedPollRes.json()) as any).status, 'consumed');

  const replayConfirmRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-owner-token',
      },
      body: JSON.stringify({ qrPayload: qrCreated.qrPayload }),
    }),
    env,
    qrDeps
  );
  assert.equal(replayConfirmRes.status, 409);

  const consumedDoc = memDb.docs.get(`qr_link_sessions/${qrCreated.sessionId}`)!;
  assert.equal(consumedDoc.status, 'consumed');
  assert.equal(consumedDoc.desktopSecretHash, '');
  assert.equal(consumedDoc.qrNonceHash, '');

  // 8. Expiration enforcement
  const expCreateRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Expired PC' }),
    }),
    env,
    qrDeps
  );
  const expCreated = (await expCreateRes.json()) as any;
  const expDoc = memDb.docs.get(`qr_link_sessions/${expCreated.sessionId}`)!;
  expDoc.expiresAtMs = Date.now() - 5000;

  const expInspectRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/inspect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-owner-token',
      },
      body: JSON.stringify({ qrPayload: expCreated.qrPayload }),
    }),
    env,
    qrDeps
  );
  assert.equal(expInspectRes.status, 410);

  const expStatusRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: expCreated.sessionId, desktopSecret: expCreated.desktopSecret }),
    }),
    env,
    qrDeps
  );
  assert.equal(expStatusRes.status, 200);
  assert.equal(((await expStatusRes.json()) as any).status, 'expired');

  // 9. Cancellation flow (mobile cancel + desktop cancel)
  const cancelCreateRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Cancelled PC' }),
    }),
    env,
    qrDeps
  );
  const cancelCreated = (await cancelCreateRes.json()) as any;
  const mobileCancelRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/cancel', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-owner-token',
      },
      body: JSON.stringify({ qrPayload: cancelCreated.qrPayload }),
    }),
    env,
    qrDeps
  );
  assert.equal(mobileCancelRes.status, 200);

  const afterCancelPoll = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: cancelCreated.sessionId,
        desktopSecret: cancelCreated.desktopSecret,
      }),
    }),
    env,
    qrDeps
  );
  assert.equal(((await afterCancelPoll.json()) as any).status, 'cancelled');

  const confirmAfterCancel = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-owner-token',
      },
      body: JSON.stringify({ qrPayload: cancelCreated.qrPayload }),
    }),
    env,
    qrDeps
  );
  assert.equal(confirmAfterCancel.status, 410);

  console.log('✅ [5/5] QR device linking API (ephemeral challenge, HMAC/nonce checks, single-use consume, replay/hijack/expiry/cancel guards) passed');
}

async function testQrSessionRelayFallback() {
  const relayEnv = {
    FIREBASE_PROJECT_ID: 'optical-quill-dcf5x',
  };
  const relayDeps = {
    verifyIdToken: async (token: string) =>
      token === 'mobile-relay-token' ? { uid: 'uid_mobile_verified_77' } : null,
  };

  // Health check reports relay readiness even without FIREBASE_SERVICE_ACCOUNT_JSON
  const healthRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/health'),
    relayEnv,
    relayDeps
  );
  const healthJson = (await healthRes.json()) as any;
  assert.equal(healthRes.status, 200);
  assert.equal(healthJson.customAuthConfigured, false);
  assert.equal(healthJson.qrRelayAvailable, true);

  // Desktop creates QR without service account (must NOT return 503)
  const createRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Mender Electron Win11' }),
    }),
    relayEnv,
    relayDeps
  );
  assert.equal(createRes.status, 200);
  const created = (await createRes.json()) as any;
  assert.equal(created.authMode, 'session_relay');
  assert.ok(String(created.qrPayload).startsWith('mender://link?token='));

  // Mobile inspects
  const inspectRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/inspect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-relay-token',
      },
      body: JSON.stringify({ qrPayload: created.qrPayload }),
    }),
    relayEnv,
    relayDeps
  );
  assert.equal(inspectRes.status, 200);

  // Mobile confirms with profile + pbkdf2_v3$ PIN hash + attempted spoofed uid/passwordHash (server must preserve pbkdf2_v3$ PIN hash & enforce verified uid)
  const samplePbkdf2Hash = `pbkdf2_v3$${'a'.repeat(64)}`;
  const sampleSalt = 'b'.repeat(32);
  const confirmRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-relay-token',
      },
      body: JSON.stringify({
        qrPayload: created.qrPayload,
        sessionProfile: {
          uid: 'uid_attacker_spoofed',
          displayName: 'Максим',
          username: 'maksim_dev',
          email: 'maksim@example.com',
          pinHash: samplePbkdf2Hash,
          pinSalt: sampleSalt,
          passwordHash: 'should_be_stripped',
          passwordSalt: 'should_be_stripped',
          twoFactorEnabled: true,
        },
      }),
    }),
    relayEnv,
    relayDeps
  );
  assert.equal(confirmRes.status, 200);
  assert.equal(((await confirmRes.json()) as any).authMode, 'session_relay');

  // Desktop polls once and receives sanitized session_relay approval bound to verified UID & preserving pbkdf2_v3$ PIN hash
  const pollRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: created.sessionId,
        desktopSecret: created.desktopSecret,
      }),
    }),
    relayEnv,
    relayDeps
  );
  assert.equal(pollRes.status, 200);
  const pollJson = (await pollRes.json()) as any;
  assert.equal(pollJson.status, 'approved');
  assert.equal(pollJson.authMode, 'session_relay');
  assert.equal(pollJson.uid, 'uid_mobile_verified_77');
  assert.equal(pollJson.requires2FaPin, true);
  assert.equal(pollJson.sessionProfile.uid, 'uid_mobile_verified_77');
  assert.equal(pollJson.sessionProfile.displayName, 'Максим');
  assert.equal(pollJson.sessionProfile.pinHash, samplePbkdf2Hash);
  assert.equal('passwordHash' in pollJson.sessionProfile, false);
  assert.equal('passwordSalt' in pollJson.sessionProfile, false);

  // Replay blocked with 410
  const replayPoll = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: created.sessionId,
        desktopSecret: created.desktopSecret,
      }),
    }),
    relayEnv,
    relayDeps
  );
  assert.equal(replayPoll.status, 410);
  assert.equal(((await replayPoll.json()) as any).status, 'consumed');

  console.log('✅ [6/7] Zero-config QR session_relay fallback (works without FIREBASE_SERVICE_ACCOUNT_JSON, preserves pbkdf2_v3$ PIN, strips secrets) passed');
}

async function testQr6DigitCodeVerification() {
  // Test both Admin (Firestore) mode with privDoc.qr6CodeEnabled=true and Relay mode with require6DigitCode
  const { sa, publicKey } = await generateEphemeralServiceAccount();
  const memDb = new InMemoryFirestoreRest();
  const env = {
    FIREBASE_PROJECT_ID: 'optical-quill-dcf5x',
    AUTH_CHALLENGE_SECRET: 'test-hmac-secret-qr6-code',
  };
  const mobileUid = 'usr_qr6_owner_1';
  await memDb.asClient().setDoc(`users/${mobileUid}`, {
    uid: mobileUid,
    displayName: 'Алия 6-Код',
    username: 'aliya_6',
    avatarUrl: 'https://example.com/a.png',
    bio: 'Bio',
    status: 'online',
    privacyLastSeen: 'everyone',
    privacyPhoto: 'everyone',
    privacyCalls: 'everyone',
    followersCount: 0,
    followingCount: 0,
  });
  await memDb.asClient().setDoc(`users_private/${mobileUid}`, {
    uid: mobileUid,
    email: 'aliya@example.kz',
    phone: '',
    pinHash: `pbkdf2_v3$${'c'.repeat(64)}`,
    pinSalt: 'd'.repeat(32),
    darkMode: false,
    notificationsEnabled: true,
    soundEnabled: true,
    twoFactorEnabled: true,
    qr6CodeEnabled: true,
  });

  const deps = {
    createFirestore: async () => ({
      db: memDb.asClient(),
      sa,
      projectId: env.FIREBASE_PROJECT_ID,
    }),
    mintCustomToken: createFirebaseCustomToken,
    verifyIdToken: async (token: string) =>
      token === 'mobile-qr6-token' ? { uid: mobileUid } : null,
  };

  // 1. Create QR challenge
  const createRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceName: 'Mender Windows 11' }),
    }),
    env,
    deps
  );
  assert.equal(createRes.status, 200);
  const created = (await createRes.json()) as any;

  // 2. Mobile confirms -> server enforces qr6CodeEnabled and issues 6-digit code in awaiting_code
  const confirmRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-qr6-token',
      },
      body: JSON.stringify({ qrPayload: created.qrPayload }),
    }),
    env,
    deps
  );
  assert.equal(confirmRes.status, 200);
  const confirmJson = (await confirmRes.json()) as any;
  assert.equal(confirmJson.status, 'awaiting_code');
  assert.equal(confirmJson.requires6DigitCode, true);
  assert.match(String(confirmJson.verificationCode), /^\d{6}$/);

  // 3. /status while awaiting_code MUST NOT leak customToken, uid, or verificationCode
  const waitPoll = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/status', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: created.sessionId,
        desktopSecret: created.desktopSecret,
      }),
    }),
    env,
    deps
  );
  assert.equal(waitPoll.status, 200);
  const waitJson = (await waitPoll.json()) as any;
  assert.equal(waitJson.status, 'awaiting_code');
  assert.equal(waitJson.requires6DigitCode, true);
  assert.equal(waitJson.attemptsLeft, 5);
  assert.equal('customToken' in waitJson, false);
  assert.equal('verificationCode' in waitJson, false);
  assert.equal('uid' in waitJson, false);

  // Replay confirm while awaiting_code must fail with 409
  const dupConfirm = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/confirm', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer mobile-qr6-token',
      },
      body: JSON.stringify({ qrPayload: created.qrPayload }),
    }),
    env,
    deps
  );
  assert.equal(dupConfirm.status, 409);

  // 4. Wrong 6-digit code decrements attemptsLeft to 4
  const wrongCode = confirmJson.verificationCode === '123456' ? '654321' : '123456';
  const badVerify = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/verify-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: created.sessionId,
        desktopSecret: created.desktopSecret,
        code: wrongCode,
      }),
    }),
    env,
    deps
  );
  assert.equal(badVerify.status, 401);
  const badVerifyJson = (await badVerify.json()) as any;
  assert.equal(badVerifyJson.attemptsLeft, 4);

  // 5. Correct 6-digit code completes login once & issues customToken
  const okVerify = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/verify-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: created.sessionId,
        desktopSecret: created.desktopSecret,
        code: confirmJson.verificationCode,
      }),
    }),
    env,
    deps
  );
  assert.equal(okVerify.status, 200);
  const okVerifyJson = (await okVerify.json()) as any;
  assert.equal(okVerifyJson.status, 'approved');
  assert.equal(okVerifyJson.uid, mobileUid);
  assert.equal(okVerifyJson.requires2FaPin, true);
  await verifyJwtSignature(okVerifyJson.customToken, publicKey);

  // Replay verify-code blocked with 410
  const replayVerify = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/verify-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: created.sessionId,
        desktopSecret: created.desktopSecret,
        code: confirmJson.verificationCode,
      }),
    }),
    env,
    deps
  );
  assert.equal(replayVerify.status, 410);

  // 6. Brute-force 5 wrong codes in session_relay locks/cancels session (429)
  const relayEnv = { FIREBASE_PROJECT_ID: 'optical-quill-dcf5x' };
  const relayDeps = {
    verifyIdToken: async (token: string) => (token === 'relay-qr6' ? { uid: 'uid_relay_6' } : null),
  };
  const rCreate = (await (
    await handleApiRequest(
      new Request('https://mender.pages.dev/api/auth/qr/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceName: 'Relay PC' }),
      }),
      relayEnv,
      relayDeps
    )
  ).json()) as any;

  const rConfirm = (await (
    await handleApiRequest(
      new Request('https://mender.pages.dev/api/auth/qr/confirm', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer relay-qr6',
        },
        body: JSON.stringify({
          qrPayload: rCreate.qrPayload,
          require6DigitCode: true,
          sessionProfile: { displayName: 'Relay', qr6CodeEnabled: true },
        }),
      }),
      relayEnv,
      relayDeps
    )
  ).json()) as any;
  assert.equal(rConfirm.status, 'awaiting_code');

  const bogusCode = rConfirm.verificationCode === '111111' ? '222222' : '111111';
  for (let i = 1; i <= 5; i++) {
    const attemptRes = await handleApiRequest(
      new Request('https://mender.pages.dev/api/auth/qr/verify-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: rCreate.sessionId,
          desktopSecret: rCreate.desktopSecret,
          code: bogusCode,
        }),
      }),
      relayEnv,
      relayDeps
    );
    assert.equal(attemptRes.status, i === 5 ? 429 : 401);
  }

  // Even the real code MUST fail after 5th wrong attempt cancelled the session
  const afterLockVerify = await handleApiRequest(
    new Request('https://mender.pages.dev/api/auth/qr/verify-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: rCreate.sessionId,
        desktopSecret: rCreate.desktopSecret,
        code: rConfirm.verificationCode,
      }),
    }),
    relayEnv,
    relayDeps
  );
  assert.equal(afterLockVerify.status, 410);

  console.log('✅ [7/7] 6-digit QR confirmation code (/confirm -> awaiting_code -> /verify-code, attempt lockout, anti-leak) passed');
}

async function testCommunitiesSecurityAndCorsAndRateLimit() {
  resetRateLimiterForTests();
  const { sa } = await generateEphemeralServiceAccount();
  const memDb = new InMemoryFirestoreRest();
  const env = {
    FIREBASE_PROJECT_ID: 'optical-quill-dcf5x',
    MENDER_ADMIN_UIDS: 'uid_platform_admin',
    MENDER_ADMIN_SECRET: 'super-secret-admin-key-80',
  };
  const ownerUid = 'uid_comm_creator_1';
  await memDb.asClient().setDoc(`users/${ownerUid}`, {
    uid: ownerUid,
    displayName: 'Артём Разработчик',
    username: 'artem_dev',
    avatarUrl: 'https://example.com/u.png',
    bio: 'Dev',
    status: 'online',
    privacyLastSeen: 'everyone',
    privacyPhoto: 'everyone',
    privacyCalls: 'everyone',
    followersCount: 0,
    followingCount: 0,
  });

  const deps = {
    createFirestore: async () => ({
      db: memDb.asClient(),
      sa,
      projectId: env.FIREBASE_PROJECT_ID,
    }),
    verifyIdToken: async (token: string) =>
      token === 'creator-token'
        ? { uid: ownerUid }
        : token === 'admin-token'
        ? { uid: 'uid_platform_admin' }
        : null,
  };

  // 1. Strict CORS allowlist verification
  const prodCors = buildCorsHeaders(
    new Request('https://mender-sigma.vercel.app/api/health', {
      headers: { Origin: 'https://mender-sigma.vercel.app' },
    }),
    env
  );
  assert.equal(prodCors['Access-Control-Allow-Origin'], 'https://mender-sigma.vercel.app');
  assert.equal(prodCors.Vary, 'Origin');

  const localCors = buildCorsHeaders(
    new Request('http://localhost:47831/api/health', {
      headers: { Origin: 'http://localhost:47831' },
    }),
    env
  );
  assert.equal(localCors['Access-Control-Allow-Origin'], 'http://localhost:47831');

  const evilCors = buildCorsHeaders(
    new Request('https://mender-sigma.vercel.app/api/health', {
      headers: { Origin: 'https://evil-phish.example' },
    }),
    env
  );
  assert.equal('Access-Control-Allow-Origin' in evilCors, false);

  // 2. Check handle blocks impersonation & accepts clean handle
  const blockedHandleRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/check-handle?handle=@mender'),
    env,
    deps
  );
  assert.equal(blockedHandleRes.status, 200);
  const blockedHandleJson = (await blockedHandleRes.json()) as any;
  assert.equal(blockedHandleJson.available, false);
  assert.equal(blockedHandleJson.restricted, true);
  assert.equal(blockedHandleJson.code, 'HANDLE_RESTRICTED');

  const okHandleRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/check-handle?handle=@Almaty_Tech'),
    env,
    deps
  );
  assert.equal(okHandleRes.status, 200);
  const okHandleJson = (await okHandleRes.json()) as any;
  assert.equal(okHandleJson.available, true);
  assert.equal(okHandleJson.normalizedHandle, 'almaty_tech');

  // 3. Create community: reject unauthenticated (401) & impersonation (400), accept valid (201) & reject duplicate (409)
  const unauthCreate = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Almaty Tech', handle: 'almaty_tech', categoryId: 'cat_tech' }),
    }),
    env,
    deps
  );
  assert.equal(unauthCreate.status, 401);

  const impCreate = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer creator-token' },
      body: JSON.stringify({ name: 'Fake Admin', handle: 'mender_official', categoryId: 'cat_tech' }),
    }),
    env,
    deps
  );
  assert.equal(impCreate.status, 400);

  const validCreate = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer creator-token' },
      body: JSON.stringify({
        name: 'Almaty Tech',
        handle: '@Almaty_Tech',
        categoryId: 'cat_tech',
        description: 'Сообщество разработчиков',
        visibility: 'public',
      }),
    }),
    env,
    deps
  );
  assert.equal(validCreate.status, 201);
  const createdJson = (await validCreate.json()) as any;
  assert.equal(createdJson.ok, true);
  assert.equal(createdJson.community.isVerified, false);
  assert.equal(createdJson.community.handle, 'almaty_tech');
  assert.equal(createdJson.community.membersCount, 1);

  const dupCreate = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer creator-token' },
      body: JSON.stringify({ name: 'Duplicate', handle: 'almaty_tech', categoryId: 'cat_tech' }),
    }),
    env,
    deps
  );
  assert.equal(dupCreate.status, 409);

  // 4. Report endpoint validates payload & creates report
  const badReport = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer creator-token' },
      body: JSON.stringify({ targetId: createdJson.community.communityId, targetType: 'community', reason: 'ab' }),
    }),
    env,
    deps
  );
  assert.equal(badReport.status, 400);

  const okReport = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer creator-token' },
      body: JSON.stringify({
        targetId: createdJson.community.communityId,
        targetType: 'community',
        reason: 'Тестовая жалоба на проверку модерации',
      }),
    }),
    env,
    deps
  );
  assert.equal(okReport.status, 201);

  // 5. Verify endpoint fails closed for normal user (403) and succeeds for platform admin (200)
  const nonAdminVerify = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer creator-token',
        'x-forwarded-for': '203.0.113.10',
      },
      body: JSON.stringify({ communityId: createdJson.community.communityId, isVerified: true }),
    }),
    env,
    deps
  );
  assert.equal(nonAdminVerify.status, 403);

  const adminVerify = await handleApiRequest(
    new Request('https://mender.pages.dev/api/communities/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token',
        'x-forwarded-for': '203.0.113.11',
      },
      body: JSON.stringify({ communityId: createdJson.community.communityId, isVerified: true }),
    }),
    env,
    deps
  );
  assert.equal(adminVerify.status, 200);
  assert.equal(((await adminVerify.json()) as any).isVerified, true);

  // 6. Sliding-window rate limit check (15/min on /verify from same IP -> 16th returns 429)
  let hit429 = false;
  for (let i = 0; i < 16; i++) {
    const rlRes = await handleApiRequest(
      new Request('https://mender.pages.dev/api/communities/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Mender-Admin-Secret': env.MENDER_ADMIN_SECRET,
          'x-forwarded-for': '203.0.113.99',
        },
        body: JSON.stringify({ communityId: createdJson.community.communityId, isVerified: true }),
      }),
      env,
      deps
    );
    if (rlRes.status === 429) {
      hit429 = true;
      break;
    }
  }
  assert.equal(hit429, true, 'Sliding-window rate limiter must return 429 after burst threshold');
  resetRateLimiterForTests();

  console.log('✅ [8/8] Mender Communities API (handle reservation, impersonation block, fail-closed verify, reports), strict CORS & IP rate-limiting passed');
}

async function testLeaveAndOwnershipTransferApi() {
  resetRateLimiterForTests();
  const { sa } = await generateEphemeralServiceAccount();
  const memDb = new InMemoryFirestoreRest();
  const env = {
    FIREBASE_PROJECT_ID: 'optical-quill-dcf5x',
  };
  const ownerUid = 'uid_ch_owner_1';
  const admin1Uid = 'uid_ch_admin_1';
  const admin2Uid = 'uid_ch_admin_2';
  const memberUid = 'uid_ch_member_1';
  const dbClient = memDb.asClient();

  for (const [uid, name] of [
    [ownerUid, 'Владелец Иван'],
    [admin1Uid, 'Админ Первый'],
    [admin2Uid, 'Админ Второй'],
    [memberUid, 'Участник Обычный'],
  ]) {
    await dbClient.setDoc(`users/${uid}`, {
      uid,
      displayName: name,
      username: uid,
      avatarUrl: '',
    });
  }

  // Seed a channel and a group with owner, 2 admins, 1 regular member, and existing messages
  for (const [chatId, type, name] of [
    ['ch_test_1', 'channel', 'Новости Mender'],
    ['grp_test_1', 'group', 'Команда Mender'],
  ] as const) {
    await dbClient.setDoc(`chats/${chatId}`, {
      chatId,
      type,
      visibility: 'public',
      name,
      description: 'Описание сохраняется',
      avatarUrl: '',
      ownerId: ownerUid,
      peerUserId: '',
      membersCount: 4,
      lastMessageText: 'Привет всем',
      lastMessageType: 'text',
      lastMessageSenderId: ownerUid,
      activeTransferId: '',
    });
    await dbClient.setDoc(`chats/${chatId}/members/${ownerUid}`, { chatId, userId: ownerUid, role: 'owner', displayName: 'Владелец Иван', avatarUrl: '' });
    await dbClient.setDoc(`chats/${chatId}/members/${admin1Uid}`, { chatId, userId: admin1Uid, role: 'admin', displayName: 'Админ Первый', avatarUrl: '' });
    await dbClient.setDoc(`chats/${chatId}/members/${admin2Uid}`, { chatId, userId: admin2Uid, role: 'admin', displayName: 'Админ Второй', avatarUrl: '' });
    await dbClient.setDoc(`chats/${chatId}/members/${memberUid}`, { chatId, userId: memberUid, role: 'member', displayName: 'Участник Обычный', avatarUrl: '' });
    await dbClient.setDoc(`chats/${chatId}/messages/msg_keep_1`, { messageId: 'msg_keep_1', chatId, senderId: ownerUid, content: 'История сообщений' });
    await dbClient.setDoc(`users/${ownerUid}/memberships/${chatId}`, { userId: ownerUid, chatId, role: 'owner', isPinned: false, isMuted: false });
    await dbClient.setDoc(`users/${admin1Uid}/memberships/${chatId}`, { userId: admin1Uid, chatId, role: 'admin', isPinned: false, isMuted: false });
    await dbClient.setDoc(`users/${admin2Uid}/memberships/${chatId}`, { userId: admin2Uid, chatId, role: 'admin', isPinned: false, isMuted: false });
    await dbClient.setDoc(`users/${memberUid}/memberships/${chatId}`, { userId: memberUid, chatId, role: 'member', isPinned: false, isMuted: false });
  }

  const deps = {
    createFirestore: async () => ({
      db: dbClient,
      sa,
      projectId: env.FIREBASE_PROJECT_ID,
    }),
    verifyIdToken: async (token: string) => {
      if (token === 'owner-tok') return { uid: ownerUid };
      if (token === 'admin1-tok') return { uid: admin1Uid };
      if (token === 'admin2-tok') return { uid: admin2Uid };
      if (token === 'member-tok') return { uid: memberUid };
      return null;
    },
  };

  // 1. Non-owner cannot initiate transfer (403); owner cannot transfer to non-admin (403)
  const nonOwnerInit = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/ownership-transfer/initiate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin1-tok' },
      body: JSON.stringify({ chatId: 'ch_test_1', targetAdminUid: admin2Uid }),
    }),
    env,
    deps
  );
  assert.equal(nonOwnerInit.status, 403);

  const nonAdminTarget = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/ownership-transfer/initiate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({ chatId: 'ch_test_1', targetAdminUid: memberUid }),
    }),
    env,
    deps
  );
  assert.equal(nonAdminTarget.status, 403);

  // 2. Initiate ownership transfer in channel -> bot message sent to admin1
  const initRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/ownership-transfer/initiate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({ chatId: 'ch_test_1', targetAdminUid: admin1Uid }),
    }),
    env,
    deps
  );
  assert.equal(initRes.status, 201);
  const initJson = (await initRes.json()) as any;
  const tr1Id = String(initJson.transfer.transferId);

  const admin1BotMsgs = Array.from(memDb.docs.entries()).filter(
    ([k]) => k.startsWith(`chats/chat_system_channels_${admin1Uid}/messages/`)
  );
  assert.ok(admin1BotMsgs.some(([, m]) => m.transferId === tr1Id && m.senderId === 'mender_channels_bot'));

  // 3. Admin1 declines -> status declined, bot notifies owner, eligibleAdmins skips admin1 & leaves admin2
  const declineRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/ownership-transfer/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin1-tok' },
      body: JSON.stringify({ transferId: tr1Id, decision: 'decline' }),
    }),
    env,
    deps
  );
  assert.equal(declineRes.status, 200);
  const declineJson = (await declineRes.json()) as any;
  assert.equal(declineJson.status, 'declined');
  assert.equal(declineJson.remainingAdmins.length, 1);
  assert.equal(declineJson.remainingAdmins[0].userId, admin2Uid);

  const statusAfterDecline = (await (
    await handleApiRequest(
      new Request('https://mender.pages.dev/api/chats/ownership-transfer/status?chatId=ch_test_1', {
        headers: { Authorization: 'Bearer owner-tok' },
      }),
      env,
      deps
    )
  ).json()) as any;
  assert.equal(statusAfterDecline.eligibleAdmins.length, 1);
  assert.equal(statusAfterDecline.eligibleAdmins[0].userId, admin2Uid);

  // 4. Offer next admin (admin2) -> admin2 accepts (testing legacy `action: 'accept'` compatibility too) -> concurrent double accept rejected (409)
  const init2Res = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/ownership-transfer/initiate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({ chatId: 'ch_test_1', targetAdminUid: admin2Uid }),
    }),
    env,
    deps
  );
  assert.equal(init2Res.status, 201);
  const tr2Id = String(((await init2Res.json()) as any).transfer.transferId);

  const acceptRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/ownership-transfer/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin2-tok' },
      body: JSON.stringify({ transferId: tr2Id, action: 'accept' }),
    }),
    env,
    deps
  );
  assert.equal(acceptRes.status, 200);
  const acceptJson = (await acceptRes.json()) as any;
  assert.equal(acceptJson.status, 'accepted');
  assert.equal(acceptJson.chat.ownerId, admin2Uid);

  // Double accept / replay must fail with 409
  const replayAccept = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/ownership-transfer/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin2-tok' },
      body: JSON.stringify({ transferId: tr2Id, decision: 'accept' }),
    }),
    env,
    deps
  );
  assert.equal(replayAccept.status, 409);

  // Messages, members, and settings stayed intact; old owner left
  assert.ok(memDb.docs.get('chats/ch_test_1/messages/msg_keep_1'));
  assert.equal(memDb.docs.get(`chats/ch_test_1/members/${admin2Uid}`)?.role, 'owner');
  assert.equal(memDb.docs.get(`chats/ch_test_1/members/${ownerUid}`), undefined);
  assert.equal(memDb.docs.get(`users/${ownerUid}/memberships/ch_test_1`), undefined);

  // 5. Ordinary owner exit in group preserves ownerId & marks membership hasLeft: true, isHidden: true
  const ownerOrdinaryLeave = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/leave', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({ chatId: 'grp_test_1' }),
    }),
    env,
    deps
  );
  assert.equal(ownerOrdinaryLeave.status, 200);
  const leaveJson = (await ownerOrdinaryLeave.json()) as any;
  assert.equal(leaveJson.ownershipPreserved, true);
  assert.equal(leaveJson.ownerId, ownerUid);
  assert.equal(memDb.docs.get('chats/grp_test_1')?.ownerId, ownerUid);
  assert.equal(memDb.docs.get(`users/${ownerUid}/memberships/grp_test_1`)?.hasLeft, true);
  assert.equal(memDb.docs.get(`users/${ownerUid}/memberships/grp_test_1`)?.isHidden, true);
  assert.equal(memDb.docs.get(`chats/grp_test_1/members/${ownerUid}`), undefined);

  // 6. Situation when no eligible admins remain (after all decline in grp_test_1)
  const gInit1 = (await (
    await handleApiRequest(
      new Request('https://mender.pages.dev/api/chats/ownership-transfer/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ chatId: 'grp_test_1', targetAdminUid: admin1Uid }),
      }),
      env,
      deps
    )
  ).json()) as any;
  await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/ownership-transfer/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin1-tok' },
      body: JSON.stringify({ transferId: gInit1.transfer.transferId, decision: 'decline' }),
    }),
    env,
    deps
  );
  const gInit2 = (await (
    await handleApiRequest(
      new Request('https://mender.pages.dev/api/chats/ownership-transfer/initiate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
        body: JSON.stringify({ chatId: 'grp_test_1', targetAdminUid: admin2Uid }),
      }),
      env,
      deps
    )
  ).json()) as any;
  const lastDeclineJson = (await (
    await handleApiRequest(
      new Request('https://mender.pages.dev/api/chats/ownership-transfer/respond', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin2-tok' },
        body: JSON.stringify({ transferId: gInit2.transfer.transferId, decision: 'decline' }),
      }),
      env,
      deps
    )
  ).json()) as any;
  assert.equal(lastDeclineJson.remainingAdmins.length, 0);
  assert.equal(memDb.docs.get('chats/grp_test_1')?.ownerId, ownerUid);

  console.log('✅ [9/10] Channel/Group ordinary leave & ownership transfer (bot prompt, decline->next admin, accept, replay lock, no admins left) passed');
}

async function testChatInvitesPrivacyAndJoinRequestsApi() {
  resetRateLimiterForTests();
  const { sa } = await generateEphemeralServiceAccount();
  const memDb = new InMemoryFirestoreRest();
  const env = {
    FIREBASE_PROJECT_ID: 'optical-quill-dcf5x',
  };
  const ownerUid = 'uid_inv_owner';
  const adminUid = 'uid_inv_admin';
  const applicant1Uid = 'uid_inv_applicant_1';
  const applicant2Uid = 'uid_inv_applicant_2';
  const dbClient = memDb.asClient();

  for (const [uid, name] of [
    [ownerUid, 'Создатель'],
    [adminUid, 'Модератор'],
    [applicant1Uid, 'Кандидат Первый'],
    [applicant2Uid, 'Кандидат Второй'],
  ]) {
    await dbClient.setDoc(`users/${uid}`, {
      uid,
      displayName: name,
      username: uid,
      avatarUrl: '',
    });
  }

  // Legacy private group created without an inviteCode or chat_invites doc yet
  await dbClient.setDoc('chats/grp_priv_legacy', {
    chatId: 'grp_priv_legacy',
    type: 'group',
    visibility: 'private',
    name: 'Закрытая беседа',
    description: 'Только по приглашению',
    avatarUrl: '',
    ownerId: ownerUid,
    peerUserId: '',
    membersCount: 2,
    inviteCode: '',
  });
  await dbClient.setDoc(`chats/grp_priv_legacy/members/${ownerUid}`, {
    chatId: 'grp_priv_legacy',
    userId: ownerUid,
    role: 'owner',
    displayName: 'Создатель',
    avatarUrl: '',
  });
  await dbClient.setDoc(`chats/grp_priv_legacy/members/${adminUid}`, {
    chatId: 'grp_priv_legacy',
    userId: adminUid,
    role: 'admin',
    displayName: 'Модератор',
    avatarUrl: '',
  });

  const deps = {
    createFirestore: async () => ({
      db: dbClient,
      sa,
      projectId: env.FIREBASE_PROJECT_ID,
    }),
    verifyIdToken: async (token: string) => {
      if (token === 'owner-tok') return { uid: ownerUid };
      if (token === 'admin-tok') return { uid: adminUid };
      if (token === 'app1-tok') return { uid: applicant1Uid };
      if (token === 'app2-tok') return { uid: applicant2Uid };
      return null;
    },
  };

  // 1. Non-member cannot resolve private chat by raw chatId (404), owner auto-heals and gets inv_ code
  const nonMemberRawRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/invite?code=grp_priv_legacy', {
      headers: { Authorization: 'Bearer app1-tok' },
    }),
    env,
    deps
  );
  assert.equal(nonMemberRawRes.status, 404);

  const ownerResolveRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/invite?code=grp_priv_legacy', {
      headers: { Authorization: 'Bearer owner-tok' },
    }),
    env,
    deps
  );
  assert.equal(ownerResolveRes.status, 200);
  const ownerInviteData = (await ownerResolveRes.json()) as any;
  assert.ok(String(ownerInviteData.invite?.inviteCode).startsWith('inv_'));
  assert.equal(ownerInviteData.invite?.visibility, 'private');
  assert.equal(ownerInviteData.invite?.joinByRequest, true);
  const inviteCode = String(ownerInviteData.invite.inviteCode);

  // Non-member CAN resolve private chat via active inviteCode
  const appResolveRes = await handleApiRequest(
    new Request(`https://mender.pages.dev/api/chats/invite?code=${inviteCode}`, {
      headers: { Authorization: 'Bearer app1-tok' },
    }),
    env,
    deps
  );
  assert.equal(appResolveRes.status, 200);
  const appInviteData = (await appResolveRes.json()) as any;
  assert.equal(appInviteData.invite?.chatId, 'grp_priv_legacy');
  assert.equal(appInviteData.isMember, false);

  // 2. Settings update: non-admin rejected (403); admin switches private -> public -> private with joinByRequest
  const nonAdminSettingsRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/settings/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer app1-tok' },
      body: JSON.stringify({ chatId: 'grp_priv_legacy', visibility: 'public', joinByRequest: false }),
    }),
    env,
    deps
  );
  assert.equal(nonAdminSettingsRes.status, 403);

  const toPublicRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/settings/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-tok' },
      body: JSON.stringify({ chatId: 'grp_priv_legacy', visibility: 'public' }),
    }),
    env,
    deps
  );
  assert.equal(toPublicRes.status, 200);
  const toPublicJson = (await toPublicRes.json()) as any;
  assert.equal(toPublicJson.chat.visibility, 'public');
  assert.equal(toPublicJson.chat.joinByRequest, false);

  // Joining while public + joinByRequest=false admits directly
  const directJoinRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/join-requests/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer app2-tok' },
      body: JSON.stringify({ inviteCode }),
    }),
    env,
    deps
  );
  assert.equal(directJoinRes.status, 201);
  assert.equal(((await directJoinRes.json()) as any).mode, 'joined');

  // Switch back to private with joinByRequest: true
  const toPrivateRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/settings/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({ chatId: 'grp_priv_legacy', visibility: 'private', joinByRequest: true }),
    }),
    env,
    deps
  );
  assert.equal(toPrivateRes.status, 200);
  const toPrivateJson = (await toPrivateRes.json()) as any;
  assert.equal(toPrivateJson.chat.visibility, 'private');
  assert.equal(toPrivateJson.chat.joinByRequest, true);

  // 3. Applicant1 cannot bypass invite code for private chat, submits join request with inviteCode
  const noCodePrivateJoin = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/join-requests/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer app1-tok' },
      body: JSON.stringify({ chatId: 'grp_priv_legacy' }),
    }),
    env,
    deps
  );
  assert.equal(noCodePrivateJoin.status, 403);

  const reqSubmitRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/join-requests/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer app1-tok' },
      body: JSON.stringify({ inviteCode }),
    }),
    env,
    deps
  );
  assert.equal(reqSubmitRes.status, 201);
  const reqSubmitJson = (await reqSubmitRes.json()) as any;
  assert.equal(reqSubmitJson.mode, 'requested');
  const reqId = String(reqSubmitJson.request.requestId);

  // List pending join requests as admin
  const listReqRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/join-requests/list?chatId=grp_priv_legacy', {
      headers: { Authorization: 'Bearer admin-tok' },
    }),
    env,
    deps
  );
  assert.equal(listReqRes.status, 200);
  const listReqJson = (await listReqRes.json()) as any;
  assert.equal(listReqJson.requests.length, 1);
  assert.equal(listReqJson.requests[0].userId, applicant1Uid);

  // 4. Reject via `action: 'reject'`, allow re-apply, then approve via `decision: 'approve'` & reject replay (409)
  const rejectRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/join-requests/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-tok' },
      body: JSON.stringify({ requestId: reqId, action: 'reject' }),
    }),
    env,
    deps
  );
  assert.equal(rejectRes.status, 200);
  assert.equal(((await rejectRes.json()) as any).status, 'rejected');

  const reapplyRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/join-requests/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer app1-tok' },
      body: JSON.stringify({ inviteCode }),
    }),
    env,
    deps
  );
  assert.equal(reapplyRes.status, 201);
  assert.equal(((await reapplyRes.json()) as any).mode, 'requested');

  const approveRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/join-requests/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({ requestId: reqId, decision: 'approve' }),
    }),
    env,
    deps
  );
  assert.equal(approveRes.status, 200);
  const approveJson = (await approveRes.json()) as any;
  assert.equal(approveJson.status, 'approved');
  assert.equal(memDb.docs.get(`chats/grp_priv_legacy/members/${applicant1Uid}`)?.role, 'member');
  assert.equal(memDb.docs.get(`users/${applicant1Uid}/memberships/grp_priv_legacy`)?.hasLeft, false);

  const replayReviewRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/join-requests/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner-tok' },
      body: JSON.stringify({ requestId: reqId, decision: 'approve' }),
    }),
    env,
    deps
  );
  assert.equal(replayReviewRes.status, 409);

  // 5. Direct-chat personal QR invite resolution (u_<uid>)
  memDb.docs.set(`users/${ownerUid}`, {
    uid: ownerUid,
    displayName: 'Владелец Лички',
    username: 'owner_dm',
    avatarUrl: '',
    bio: 'Личный диалог',
    status: 'online',
  });

  const directQrRes = await handleApiRequest(
    new Request(`https://mender.pages.dev/api/chats/invite?code=u_${ownerUid}`, {
      headers: { Authorization: 'Bearer app1-tok' },
    }),
    env,
    deps
  );
  assert.equal(directQrRes.status, 200);
  const directQrJson = (await directQrRes.json()) as any;
  assert.equal(directQrJson.invite?.chatType, 'direct');
  assert.equal(directQrJson.invite?.ownerId, ownerUid);
  assert.equal(directQrJson.invite?.targetUsername, 'owner_dm');

  const missingDirectQrRes = await handleApiRequest(
    new Request('https://mender.pages.dev/api/chats/invite?code=u_missing_user_999', {
      headers: { Authorization: 'Bearer app1-tok' },
    }),
    env,
    deps
  );
  assert.equal(missingDirectQrRes.status, 404);

  console.log('✅ [10/10] Chat invites, direct QR access, privacy settings toggle & join-requests approval/rejection passed');
}

async function main() {
  await testRulesStaticHardening();
  testVersionSynchronization();
  await testCustomAuthAndRecoveryApi();
  await testQrSessionRelayFallback();
  await testQr6DigitCodeVerification();
  await testCommunitiesSecurityAndCorsAndRateLimit();
  await testLeaveAndOwnershipTransferApi();
  await testChatInvitesPrivacyAndJoinRequestsApi();
  console.log('\n🎉 All Mender 8.0 security, version, Custom Auth, QR linking, 6-digit OTP, Communities, Leave/Transfer, Invites/Requests, CORS, rate-limit, and TURN verification checks passed.');
}

main().catch(err => {
  console.error('❌ Verification failed:', err);
  process.exit(1);
});
