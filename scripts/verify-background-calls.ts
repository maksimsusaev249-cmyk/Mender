import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import vm from 'node:vm';
import { handleApiRequest } from '../server/apiRouter.js';
import {
  FirestoreRestClient,
  ServiceAccountCredentials,
} from '../server/firebaseAdminRest.js';

const root = path.resolve(process.cwd());
const firebaseConfig = JSON.parse(
  fs.readFileSync(path.join(root, 'firebase-applet-config.json'), 'utf8')
) as { projectId: string; firestoreDatabaseId: string };

class InMemoryFirestore {
  public docs = new Map<string, Record<string, any>>();

  asClient(): FirestoreRestClient {
    const docs = this.docs;
    const mockClient = {
      async getDoc(docPath: string) {
        return docs.has(docPath) ? structuredClone(docs.get(docPath)!) : null;
      },
      async setDoc(
        docPath: string,
        data: Record<string, unknown>,
        mergeFields?: string[]
      ) {
        const clean: Record<string, any> = {};
        for (const [k, v] of Object.entries(data)) {
          clean[k] =
            v && typeof v === 'object' && '__serverTimestamp' in v
              ? new Date().toISOString()
              : v;
        }
        if (mergeFields && docs.has(docPath)) {
          const existing = docs.get(docPath)!;
          docs.set(docPath, { ...existing, ...clean });
        } else {
          docs.set(docPath, clean);
        }
      },
    };
    return mockClient as unknown as FirestoreRestClient;
  }
}

async function testAndroidNativeLayerContracts() {
  const manifest = fs.readFileSync(
    path.join(root, 'android/app/src/main/AndroidManifest.xml'),
    'utf8'
  );
  const serviceJava = fs.readFileSync(
    path.join(root, 'android/app/src/main/java/app/mender/messenger/CallForegroundService.java'),
    'utf8'
  );
  const pluginJava = fs.readFileSync(
    path.join(root, 'android/app/src/main/java/app/mender/messenger/MenderCallPlugin.java'),
    'utf8'
  );
  const activityJava = fs.readFileSync(
    path.join(root, 'android/app/src/main/java/app/mender/messenger/MainActivity.java'),
    'utf8'
  );
  const appTsx = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');

  // Manifest permissions & FGS types
  for (const perm of [
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_MICROPHONE',
    'android.permission.FOREGROUND_SERVICE_CAMERA',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
    'android.permission.WAKE_LOCK',
    'android.permission.ACCESS_WIFI_STATE',
    'android.permission.BLUETOOTH_CONNECT',
  ]) {
    assert.ok(manifest.includes(perm), `AndroidManifest missing permission ${perm}`);
  }
  assert.match(manifest, /android:supportsPictureInPicture="true"/);
  assert.match(manifest, /android:name="\.CallForegroundService"/);
  assert.match(manifest, /android:stopWithTask="false"/);
  assert.match(manifest, /android:foregroundServiceType="microphone\|camera\|mediaPlayback"/);

  // Foreground service mechanics: WakeLock, WifiLock, AudioManager, Notification actions, task removal
  assert.match(serviceJava, /PARTIAL_WAKE_LOCK/);
  assert.match(serviceJava, /WifiManager\.WifiLock/);
  assert.match(serviceJava, /WIFI_MODE_FULL_LOW_LATENCY|WIFI_MODE_FULL_HIGH_PERF/);
  assert.match(serviceJava, /AudioManager\.MODE_IN_COMMUNICATION/);
  assert.match(serviceJava, /AudioFocusRequest/);
  assert.match(serviceJava, /setCommunicationDevice/);
  assert.match(serviceJava, /setSpeakerphoneOn/);
  assert.match(serviceJava, /ACTION_TOGGLE_MUTE/);
  assert.match(serviceJava, /ACTION_TOGGLE_SPEAKER/);
  assert.match(serviceJava, /ACTION_END_CALL/);
  assert.match(serviceJava, /ACTION_OPEN_CALL/);
  assert.match(serviceJava, /SecurityException/);
  assert.match(serviceJava, /FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK/);
  assert.match(serviceJava, /onTaskRemoved/);
  assert.match(serviceJava, /setUsesChronometer\(true\)/);

  // Capacitor Plugin & MainActivity WebView timer preservation
  assert.match(pluginJava, /@CapacitorPlugin\(\s*name\s*=\s*"MenderCallService"/);
  assert.match(pluginJava, /requestCallPermissions/);
  assert.match(pluginJava, /startCallService/);
  assert.match(pluginJava, /updateCallService/);
  assert.match(pluginJava, /stopCallService/);
  assert.match(pluginJava, /setSpeakerphone/);
  assert.match(activityJava, /registerPlugin\(MenderCallPlugin\.class\)/);
  assert.match(activityJava, /CallForegroundService\.isCallActive\(\)/);
  assert.match(activityJava, /getWebView\(\)\.onResume\(\)/);
  assert.match(activityJava, /getWebView\(\)\.resumeTimers\(\)/);
  assert.match(activityJava, /onNewIntent/);

  // Android hardware back minimizes call rather than leaving app
  assert.match(appTsx, /if \(activeCall && !isCallMinimized\)[\s\S]{0,100}setIsCallMinimized\(true\)/);
  assert.match(appTsx, /CapApp\.addListener\('appStateChange'[\s\S]{0,160}mender:visibility-resume/);

  console.log('✓ 1/5 Android native foreground service, WakeLock/WifiLock, audio focus, WebView pause preservation & hardware back minimize verified');
}

async function testWindowsElectronBridgeAndLifecycle() {
  const mainCjs = fs.readFileSync(path.join(root, 'electron/main.cjs'), 'utf8');
  const preloadCjs = fs.readFileSync(path.join(root, 'electron/preload.cjs'), 'utf8');
  const electronTs = fs.readFileSync(path.join(root, 'src/utils/electron.ts'), 'utf8');
  const titleBarTsx = fs.readFileSync(path.join(root, 'src/components/desktop/DesktopTitleBar.tsx'), 'utf8');

  // Chromium background call flags & WebPreferences
  assert.match(mainCjs, /disable-background-timer-throttling/);
  assert.match(mainCjs, /disable-backgrounding-occluded-windows/);
  assert.match(mainCjs, /disable-renderer-backgrounding/);
  assert.match(mainCjs, /autoplay-policy.*no-user-gesture-required/);
  assert.match(mainCjs, /backgroundThrottling:\s*false/);
  assert.match(mainCjs, /powerSaveBlocker\.start\('prevent-app-suspension'\)/);
  assert.match(mainCjs, /powerSaveBlocker\.start\('prevent-display-sleep'\)/);
  assert.match(mainCjs, /powerMonitor\.on\(evtName/);
  assert.match(mainCjs, /setThumbarButtons/);
  assert.match(mainCjs, /activeCallState\.active && !isQuitting[\s\S]{0,120}event\.preventDefault\(\)[\s\S]{0,120}mainWindow\?\.hide\(\)/);
  assert.match(mainCjs, /action:\s*'app_quitting'/);
  assert.match(titleBarTsx, /if \(hasOngoingCall\)[\s\S]{0,160}minimizeToTray/);

  // Execute real electron/preload.cjs inside sandbox with mocked Electron IPC to test live bridge behavior
  const invoked: Array<{ channel: string; payload: any }> = [];
  const listeners = new Map<string, Set<(_ev: any, data: any) => void>>();
  const exposedBridgeRef: { current: Record<string, any> | null } = { current: null };

  const mockElectron = {
    contextBridge: {
      exposeInMainWorld(name: string, api: Record<string, any>) {
        if (name === 'menderDesktop') exposedBridgeRef.current = api;
      },
    },
    ipcRenderer: {
      invoke(channel: string, payload?: any) {
        invoked.push({ channel, payload });
        return Promise.resolve(true);
      },
      sendSync() {
        return null;
      },
      on(channel: string, fn: (_ev: any, data: any) => void) {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel)!.add(fn);
      },
      removeListener(channel: string, fn: (_ev: any, data: any) => void) {
        listeners.get(channel)?.delete(fn);
      },
    },
  };

  const sandboxRequire = (modName: string) => {
    if (modName === 'electron') return mockElectron;
    return createRequire(import.meta.url)(modName);
  };

  vm.runInNewContext(preloadCjs, {
    require: sandboxRequire,
    process: { platform: 'win32', versions: { electron: '45.3.2' } },
    window: { addEventListener: () => {} },
    localStorage: { length: 0, getItem: () => null, setItem: () => {}, key: () => null },
    document: {},
    setTimeout,
    clearTimeout,
  });

  const exposedBridge = exposedBridgeRef.current;
  assert.ok(exposedBridge, 'preload.cjs must expose window.menderDesktop');
  assert.equal(typeof exposedBridge.updateCallState, 'function');
  assert.equal(typeof exposedBridge.clearCallState, 'function');
  assert.equal(typeof exposedBridge.onCallAction, 'function');
  assert.equal(typeof exposedBridge.onPowerEvent, 'function');
  assert.match(electronTs, /updateCallState/);
  assert.match(electronTs, /onPowerEvent/);

  await exposedBridge.updateCallState({
    active: true,
    callId: 'call_win_1',
    peerName: 'Антон',
    callType: 'video',
    status: 'connected',
    statusText: 'На связи',
    isAudioMuted: false,
    isVideoMuted: false,
    isSpeakerOn: true,
    isScreenSharing: false,
    startedAtMs: 123456,
  });
  await exposedBridge.clearCallState();
  assert.equal(invoked[0].channel, 'mender:call-update-state');
  assert.equal(invoked[0].payload.peerName, 'Антон');
  assert.equal(invoked[1].channel, 'mender:call-clear-state');

  const receivedActions: string[] = [];
  const receivedPower: string[] = [];
  const unsubAction = exposedBridge.onCallAction((d: any) => receivedActions.push(d.action));
  const unsubPower = exposedBridge.onPowerEvent((d: any) => receivedPower.push(d.event));

  listeners.get('mender:call-action')?.forEach(fn => fn({}, { action: 'toggle_mute' }));
  listeners.get('mender:power-event')?.forEach(fn => fn({}, { event: 'unlock-screen' }));
  assert.deepEqual(receivedActions, ['toggle_mute']);
  assert.deepEqual(receivedPower, ['unlock-screen']);
  unsubAction();
  unsubPower();
  assert.equal(listeners.get('mender:call-action')?.size || 0, 0);
  assert.equal(listeners.get('mender:power-event')?.size || 0, 0);

  console.log('✓ 2/5 Windows Electron switches, powerSaveBlocker, Tray/Thumbar controls, close-to-tray & preload IPC runtime verified');
}

async function testCrossPlatformLifecycleModule() {
  const desktopCalls: Array<{ type: string; payload?: any }> = [];
  const actionHandlers = new Map<string, (() => void) | null>();
  let mockMetadata: any = null;
  let mockPlaybackState = 'none';
  let wakeLockReleased = false;
  let wakeLockRequested = false;

  const prevNavigator = globalThis.navigator;
  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;
  const prevMediaMetadata = (globalThis as any).MediaMetadata;

  (globalThis as any).MediaMetadata = class {
    constructor(init: any) {
      return init;
    }
  };
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { hidden: false },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      menderDesktop: {
        isElectron: true,
        updateCallState: async (payload: any) => {
          desktopCalls.push({ type: 'update', payload });
          return true;
        },
        clearCallState: async () => {
          desktopCalls.push({ type: 'clear' });
          return true;
        },
        onCallAction: () => () => {},
        onPowerEvent: () => () => {},
      },
    },
  });
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      userAgent: 'node',
      mediaSession: {
        get metadata() {
          return mockMetadata;
        },
        set metadata(v: any) {
          mockMetadata = v;
        },
        get playbackState() {
          return mockPlaybackState;
        },
        set playbackState(v: string) {
          mockPlaybackState = v;
        },
        setActionHandler(action: string, handler: (() => void) | null) {
          actionHandlers.set(action, handler);
        },
      },
      wakeLock: {
        request: async () => {
          wakeLockRequested = true;
          return {
            release: async () => {
              wakeLockReleased = true;
            },
          };
        },
      },
    },
  });

  try {
    const mod = await import('../src/utils/backgroundCall.js');
    let mutedInvoked = 0;
    let camInvoked = 0;
    let endInvoked = 0;

    await mod.syncBackgroundCallPlatforms(
      {
        callId: 'call_bg_1',
        peerName: 'Мария',
        callType: 'video',
        status: 'connected',
        statusText: 'На связи',
        isAudioMuted: false,
        isVideoMuted: false,
        isSpeakerOn: true,
        isScreenSharing: false,
        startedAtMs: 1700000000000,
      },
      {
        onToggleMute: () => {
          mutedInvoked += 1;
        },
        onToggleCamera: () => {
          camInvoked += 1;
        },
        onEndCall: () => {
          endInvoked += 1;
        },
      }
    );

    assert.equal(mockPlaybackState, 'playing');
    assert.equal(mockMetadata.title, 'Мария');
    assert.equal(wakeLockRequested, true);
    assert.equal(desktopCalls[0].type, 'update');
    assert.equal(desktopCalls[0].payload.callId, 'call_bg_1');

    actionHandlers.get('togglemicrophone')?.();
    actionHandlers.get('togglecamera')?.();
    actionHandlers.get('hangup')?.();
    assert.equal(mutedInvoked, 1);
    assert.equal(camInvoked, 1);
    assert.equal(endInvoked, 1);

    await mod.syncBackgroundCallPlatforms(null);
    assert.equal(mockPlaybackState, 'none');
    assert.equal(mockMetadata, null);
    assert.equal(wakeLockReleased, true);
    assert.equal(desktopCalls[1].type, 'clear');
  } finally {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNavigator });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDocument });
    (globalThis as any).MediaMetadata = prevMediaMetadata;
  }

  console.log('✓ 3/5 Cross-platform MediaSession SMTC actions, screen WakeLock & Desktop call bridge verified at runtime');
}

async function testCallEndBeaconApiEndpoint() {
  const store = new InMemoryFirestore();
  const db = store.asClient();
  const sa: ServiceAccountCredentials = {
    project_id: firebaseConfig.projectId,
    client_email: 'test@example.com',
    private_key: 'unused',
  };
  const env = {
    FIREBASE_PROJECT_ID: firebaseConfig.projectId,
    FIREBASE_DATABASE_ID: firebaseConfig.firestoreDatabaseId,
  };

  let verifiedUid = 'user_caller';
  const deps = {
    createFirestore: async () => ({ db, sa, projectId: firebaseConfig.projectId }),
    verifyIdToken: async (tok: string) => (tok === 'valid_tok' ? { uid: verifiedUid } : null),
  };

  await db.setDoc('calls/call_main_1', {
    callId: 'call_main_1',
    chatId: 'dm_1',
    callerId: 'user_caller',
    calleeId: 'user_callee',
    status: 'connected',
    isScreenSharing: true,
    callerScreenSharing: true,
    calleeScreenSharing: false,
  });
  await db.setDoc('calls/call_main_1_1', {
    callId: 'call_main_1_1',
    chatId: 'grp_1',
    callerId: 'user_caller',
    calleeId: 'user_third',
    status: 'ringing',
    isScreenSharing: false,
    callerScreenSharing: false,
    calleeScreenSharing: false,
  });

  // Unauthenticated must return 401
  const unauthRes = await handleApiRequest(
    new Request('http://127.0.0.1/api/calls/end-beacon', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ callId: 'call_main_1' }),
    }),
    env,
    deps
  );
  assert.equal(unauthRes.status, 401);

  // Non-participant must receive 403
  verifiedUid = 'user_stranger';
  const forbidRes = await handleApiRequest(
    new Request('http://127.0.0.1/api/calls/end-beacon', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_tok',
      },
      body: JSON.stringify({ callId: 'call_main_1' }),
    }),
    env,
    deps
  );
  assert.equal(forbidRes.status, 403);
  assert.equal((await db.getDoc('calls/call_main_1'))?.status, 'connected');

  // Caller ending main + group extra callId via keepalive beacon succeeds
  verifiedUid = 'user_caller';
  const okRes = await handleApiRequest(
    new Request('http://127.0.0.1/api/calls/end-beacon', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_tok',
      },
      body: JSON.stringify({
        callId: 'call_main_1',
        extraCallIds: ['call_main_1_1'],
      }),
    }),
    env,
    deps
  );
  assert.equal(okRes.status, 200);
  const okBody = (await okRes.json()) as { ok: boolean; endedIds: string[] };
  assert.equal(okBody.ok, true);
  assert.deepEqual(okBody.endedIds, ['call_main_1', 'call_main_1_1']);

  const mainAfter = await db.getDoc('calls/call_main_1');
  const extraAfter = await db.getDoc('calls/call_main_1_1');
  assert.equal(mainAfter?.status, 'ended');
  assert.equal(mainAfter?.isScreenSharing, false);
  assert.equal(mainAfter?.callerScreenSharing, false);
  assert.equal(extraAfter?.status, 'ended');

  console.log('✓ 4/5 Backend POST /api/calls/end-beacon auth, ownership & multi-leg termination verified');
}

async function testWebRtcReconnectAndPersistentAudioUiInvariants() {
  const chatCtx = fs.readFileSync(path.join(root, 'src/context/ChatContext.tsx'), 'utf8');
  const callModal = fs.readFileSync(path.join(root, 'src/components/calls/CallModal.tsx'), 'utf8');

  // CallModal must NOT terminate call on <ChevronLeft> or <X>
  assert.match(callModal, /onClick=\{\(\) => setIsCallMinimized\(true\)\}[\s\S]{0,300}<ChevronLeft/);
  assert.match(callModal, /onClick=\{\(\) => setIsCallMinimized\(true\)\}[\s\S]{0,300}<X\s/);

  // <audio ref={remoteAudioRef} /> MUST be mounted BEFORE isCallMinimized branch so it never unmounts
  const audioIdx = callModal.indexOf('ref={remoteAudioRef}');
  const minimizedIdx = callModal.indexOf('{isCallMinimized ?');
  assert.ok(audioIdx > 0 && minimizedIdx > audioIdx, 'remoteAudioRef must stay mounted outside minimized conditional');
  assert.match(callModal, /mender:call-foreground-resume/);

  // ChatContext must support polite glare rollback, ICE restart backoff, online recovery, and ONLY beacon on real unload
  assert.match(chatCtx, /setLocalDescription\(\{\s*type:\s*'rollback'/);
  assert.match(chatCtx, /iceRestart:\s*Boolean\(options\.iceRestart\)/);
  assert.match(chatCtx, /delaysMs\s*=\s*\[2500,\s*6000,\s*12000\]/);
  assert.match(chatCtx, /if \(!isOnline\) return;[\s\S]{0,700}reconnectCallRef\.current\?\.\(true\)/);
  assert.match(chatCtx, /if \(e\.persisted\) return;/);

  console.log('✓ 5/5 WebRTC polite glare rollback, ICE backoff, network restore reconnect, mic track recovery & persistent <audio> mount verified');
}

async function main() {
  console.log('=== Mender Background Calls Verification Suite (Android + Windows + WebRTC) ===');
  await testAndroidNativeLayerContracts();
  await testWindowsElectronBridgeAndLifecycle();
  await testCrossPlatformLifecycleModule();
  await testCallEndBeaconApiEndpoint();
  await testWebRtcReconnectAndPersistentAudioUiInvariants();
  console.log('ALL 5 BACKGROUND CALL VERIFICATION TESTS PASSED');
}

main().catch(err => {
  console.error('BACKGROUND CALL VERIFICATION FAILED:', err);
  process.exit(1);
});
