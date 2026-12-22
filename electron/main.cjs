const electronApi = require('electron');
const isElectronRuntime = Boolean(
  electronApi && typeof electronApi === 'object' && electronApi.app
);
const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  ipcMain,
  shell,
  session,
  dialog,
  Notification,
  desktopCapturer,
  nativeImage,
  screen,
  powerSaveBlocker,
  powerMonitor,
} = isElectronRuntime ? electronApi : {};
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

const APP_ID = 'app.mender.desktop';
const PREFERRED_PORTS = [47831, 47832, 47833, 47834, 47835, 0];
const DEFAULT_REMOTE_ORIGIN = 'https://mender-sigma.vercel.app';
const ENV_REMOTE_ORIGIN = (process.env.MENDER_API_ORIGIN || DEFAULT_REMOTE_ORIGIN)
  .trim()
  .replace(/\/+$/, '');
let currentRemoteOrigin = ENV_REMOTE_ORIGIN;

function getAppVersionSafe() {
  if (isElectronRuntime && app?.getVersion) {
    return app.getVersion();
  }
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '..', 'package.json'), 'utf8')
    );
    return String(pkg?.version || '7.8.0');
  } catch {
    return '7.8.0';
  }
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.apk': 'application/vnd.android.package-archive',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

let mainWindow = null;
let tray = null;
let localServer = null;
let isQuitting = false;
let appSuspensionBlockerId = null;
let displaySleepBlockerId = null;

let activeCallState = {
  active: false,
  callId: '',
  peerName: 'Собеседник',
  callType: 'audio',
  status: 'idle',
  statusText: '',
  isAudioMuted: false,
  isVideoMuted: true,
  isSpeakerOn: true,
  isScreenSharing: false,
  startedAtMs: 0,
};

if (isElectronRuntime) {
  if (process.platform === 'win32') {
    app.setAppUserModelId(APP_ID);
  }

  // Prevent Chromium/Windows occlusion and timer throttling during background audio/video calls
  app.commandLine.appendSwitch('disable-background-timer-throttling');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.commandLine.appendSwitch('disable-renderer-backgrounding');
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

  const gotSingleInstanceLock = app.requestSingleInstanceLock();
  if (!gotSingleInstanceLock) {
    app.quit();
    process.exit(0);
  }
}

function getAssetPath(...segments) {
  const appRoot = path.resolve(__dirname, '..');
  return path.join(appRoot, ...segments);
}

function getWindowStateFile() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function getDesktopKvFile() {
  return path.join(app.getPath('userData'), 'mender-desktop-kv.json');
}

function getDesktopConfigFile() {
  return path.join(app.getPath('userData'), 'mender-desktop-config.json');
}

function normalizeRemoteOrigin(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    return parsed.origin;
  } catch {
    return '';
  }
}

function readDesktopConfigObject() {
  try {
    const file = getDesktopConfigFile();
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeDesktopConfigObject(patch) {
  try {
    const next = { ...readDesktopConfigObject(), ...patch };
    fs.writeFileSync(getDesktopConfigFile(), JSON.stringify(next), 'utf8');
  } catch {
    // ignore config write errors
  }
}

function loadDesktopConfigOrigin() {
  try {
    const parsed = readDesktopConfigObject();
    const saved = normalizeRemoteOrigin(parsed?.remoteApiOrigin);
    return saved || ENV_REMOTE_ORIGIN;
  } catch {
    return ENV_REMOTE_ORIGIN;
  }
}

function saveDesktopConfigOrigin(nextOrigin) {
  const normalized = normalizeRemoteOrigin(nextOrigin) || DEFAULT_REMOTE_ORIGIN;
  currentRemoteOrigin = normalized;
  writeDesktopConfigObject({ remoteApiOrigin: normalized });
  return normalized;
}

async function applyElectronNetworkProfile(payload) {
  const rawProxy = typeof payload?.proxyRules === 'string' ? payload.proxyRules.trim() : '';
  const rawDns = typeof payload?.dnsServer === 'string' ? payload.dnsServer.trim() : '';

  try {
    const desktopSession = session.fromPartition(DESKTOP_PARTITION);
    if (rawProxy) {
      await desktopSession.setProxy({ proxyRules: rawProxy });
    } else {
      await desktopSession.setProxy({ mode: 'system' });
    }
  } catch (err) {
    return { ok: false, error: err?.message || 'PROXY_APPLY_FAILED' };
  }

  try {
    if (typeof app.configureHostResolver === 'function') {
      if (rawDns && rawDns.startsWith('https://')) {
        app.configureHostResolver({
          enableBuiltInResolver: true,
          secureDnsMode: 'secure',
          secureDnsServers: [rawDns],
        });
      } else {
        app.configureHostResolver({
          enableBuiltInResolver: true,
          secureDnsMode: 'automatic',
          secureDnsServers: [],
        });
      }
    }
  } catch {
    // ignore if unsupported by OS/Chromium runtime
  }

  writeDesktopConfigObject({
    proxyRules: rawProxy || '',
    dnsServer: rawDns || '',
  });
  return { ok: true, proxyRules: rawProxy || '', dnsServer: rawDns || '' };
}

const DESKTOP_PARTITION = 'persist:mender';
let boundLocalOrigin = '';
let ipv6LocalServer = null;

function getDefaultBoundsForLaptop() {
  try {
    const primary = screen.getPrimaryDisplay();
    const wa = primary?.workArea || { x: 0, y: 0, width: 1280, height: 760 };
    const width = Math.min(1200, Math.max(740, wa.width - 40));
    const height = Math.min(740, Math.max(520, wa.height - 32));
    return {
      width,
      height,
      x: Math.round(wa.x + Math.max(0, (wa.width - width) / 2)),
      y: Math.round(wa.y + Math.max(0, (wa.height - height) / 2)),
      isMaximized: false,
    };
  } catch {
    return { width: 1100, height: 680, isMaximized: false };
  }
}

function loadWindowState() {
  const defaults = getDefaultBoundsForLaptop();
  try {
    const raw = fs.readFileSync(getWindowStateFile(), 'utf8');
    const parsed = JSON.parse(raw);
    const primaryWa = screen.getPrimaryDisplay()?.workArea || {
      x: 0,
      y: 0,
      width: 1280,
      height: 760,
    };
    const requestedW = Number.isFinite(parsed.width) ? parsed.width : defaults.width;
    const requestedH = Number.isFinite(parsed.height) ? parsed.height : defaults.height;
    const width = Math.min(primaryWa.width, Math.max(720, requestedW));
    const height = Math.min(primaryWa.height, Math.max(500, requestedH));

    let x = Number.isFinite(parsed.x) ? parsed.x : defaults.x;
    let y = Number.isFinite(parsed.y) ? parsed.y : defaults.y;

    const displays = screen.getAllDisplays();
    const isVisibleOnAnyDisplay = displays.some(d => {
      const b = d.workArea;
      return x >= b.x - 100 && x <= b.x + b.width - 120 && y >= b.y - 20 && y <= b.y + b.height - 80;
    });
    if (!isVisibleOnAnyDisplay) {
      x = Math.round(primaryWa.x + Math.max(0, (primaryWa.width - width) / 2));
      y = Math.round(primaryWa.y + Math.max(0, (primaryWa.height - height) / 2));
    }

    return {
      width,
      height,
      x,
      y,
      isMaximized: Boolean(parsed.isMaximized),
    };
  } catch {
    return defaults;
  }
}

function saveWindowState(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const isMaximized = win.isMaximized();
    const bounds = isMaximized ? win.getNormalBounds() : win.getBounds();
    const state = {
      width: bounds.width,
      height: bounds.height,
      x: bounds.x,
      y: bounds.y,
      isMaximized,
    };
    fs.writeFileSync(getWindowStateFile(), JSON.stringify(state), 'utf8');
  } catch {
    // ignore state save failure
  }
}

function httpGetProbe(targetUrlStr, timeoutMs = 5000) {
  return new Promise(resolve => {
    const startedAt = Date.now();
    try {
      const targetUrl = new URL(targetUrlStr);
      const client = targetUrl.protocol === 'https:' ? https : http;
      const req = client.request(
        targetUrl,
        {
          method: 'GET',
          headers: {
            Accept: 'application/json, text/plain, */*',
            'Cache-Control': 'no-cache',
            'User-Agent': 'MenderDesktop/7.8.0',
          },
          timeout: timeoutMs,
        },
        res => {
          const chunks = [];
          res.on('data', c => chunks.push(c));
          res.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            let json = null;
            try {
              json = raw ? JSON.parse(raw) : null;
            } catch {
              json = null;
            }
            resolve({
              ok: (res.statusCode || 500) < 500,
              statusCode: res.statusCode || 0,
              latencyMs: Date.now() - startedAt,
              json,
            });
          });
        }
      );
      req.on('error', err => {
        resolve({
          ok: false,
          statusCode: 0,
          latencyMs: Date.now() - startedAt,
          error: err?.code || err?.message || 'NETWORK_ERROR',
        });
      });
      req.on('timeout', () => {
        req.destroy(new Error('TIMEOUT'));
      });
      req.end();
    } catch (err) {
      resolve({
        ok: false,
        statusCode: 0,
        latencyMs: Date.now() - startedAt,
        error: err?.message || 'INVALID_URL',
      });
    }
  });
}

async function probeRemoteNetwork(remoteOrigin = currentRemoteOrigin) {
  const targetOrigin = normalizeRemoteOrigin(remoteOrigin);
  if (!targetOrigin) {
    return {
      ok: false,
      offline: true,
      online: false,
      serverReachable: false,
      remoteOrigin: '',
      latencyMs: 0,
      statusCode: 0,
      customAuthConfigured: false,
      error: 'REMOTE_API_NOT_CONFIGURED',
    };
  }

  const healthUrl = `${targetOrigin}/api/health`;
  const primary = await httpGetProbe(healthUrl, 5000);
  if (primary.ok) {
    return {
      ok: true,
      offline: false,
      online: true,
      serverReachable: true,
      remoteOrigin: targetOrigin,
      latencyMs: primary.latencyMs,
      statusCode: primary.statusCode,
      customAuthConfigured: Boolean(primary.json?.customAuthConfigured),
      firebaseProjectId:
        typeof primary.json?.firebaseProjectId === 'string'
          ? primary.json.firebaseProjectId
          : undefined,
      firestoreDatabaseId:
        typeof primary.json?.firestoreDatabaseId === 'string'
          ? primary.json.firestoreDatabaseId
          : undefined,
    };
  }

  // Fallback check against Firebase endpoint in case internet works even if backend origin is temporarily slow
  const fbProbe = await httpGetProbe('https://firestore.googleapis.com/', 4000);
  const internetReachable = Boolean(fbProbe.statusCode > 0);
  return {
    ok: false,
    offline: !internetReachable,
    online: internetReachable,
    serverReachable: false,
    remoteOrigin: targetOrigin,
    latencyMs: primary.latencyMs,
    statusCode: primary.statusCode,
    customAuthConfigured: false,
    error: primary.error || 'SERVER_UNREACHABLE',
  };
}

function proxyRemoteApi(req, res, remoteOrigin) {
  const sendOfflineFallback = reason => {
    if (res.headersSent) return;
    res.writeHead(503, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(
      JSON.stringify({
        ok: false,
        offline: true,
        error: 'NETWORK_UNREACHABLE',
        networkError: true,
        reason: reason || 'NETWORK_UNREACHABLE',
        offlineFallback: true,
        localServerActive: true,
        serverReachable: false,
        customAuthConfigured: false,
        remoteOrigin,
      })
    );
  };

  try {
    const targetUrl = new URL(req.url || '/api/health', remoteOrigin);
    const client = targetUrl.protocol === 'https:' ? https : http;
    const chunks = [];
    req.on('error', err => {
      sendOfflineFallback(err?.code || err?.message);
    });
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
      const forwardHeaders = { ...req.headers };
      delete forwardHeaders['content-length'];
      delete forwardHeaders['Content-Length'];
      delete forwardHeaders.connection;
      delete forwardHeaders['keep-alive'];
      delete forwardHeaders['proxy-connection'];
      delete forwardHeaders['transfer-encoding'];
      delete forwardHeaders.origin;
      delete forwardHeaders.referer;
      forwardHeaders.host = targetUrl.host;
      forwardHeaders.origin = targetUrl.origin;

      const proxyReq = client.request(
        targetUrl,
        {
          method: req.method || 'GET',
          headers: forwardHeaders,
          timeout: 10000,
        },
        proxyRes => {
          const outHeaders = { ...proxyRes.headers };
          delete outHeaders['transfer-encoding'];
          delete outHeaders.connection;
          delete outHeaders['keep-alive'];
          delete outHeaders['proxy-connection'];
          res.writeHead(proxyRes.statusCode || 502, outHeaders);
          proxyRes.pipe(res);
        }
      );
      proxyReq.on('error', err => {
        sendOfflineFallback(err?.code || err?.message);
      });
      proxyReq.on('timeout', () => {
        proxyReq.destroy(new Error('TIMEOUT'));
      });
      if (body && !['GET', 'HEAD'].includes((req.method || 'GET').toUpperCase())) {
        proxyReq.write(body);
      }
      proxyReq.end();
    });
  } catch (err) {
    sendOfflineFallback(err?.message);
  }
}

function startLocalDistServer(distDir) {
  const handleRequest = async (req, res) => {
    const rawUrl = req.url || '/';
    const cleanUrlPath = decodeURIComponent(rawUrl.split('?')[0] || '/');
    const remoteApiOrigin = currentRemoteOrigin;

    if (cleanUrlPath === '/api/desktop-network') {
      const status = await probeRemoteNetwork(remoteApiOrigin);
      res.writeHead(status.serverReachable ? 200 : 503, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(status));
      return;
    }

    if (cleanUrlPath.startsWith('/api/')) {
      if (remoteApiOrigin) {
        proxyRemoteApi(req, res, remoteApiOrigin);
        return;
      }

      if (cleanUrlPath === '/api/health') {
        res.writeHead(503, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        });
        res.end(
          JSON.stringify({
            ok: false,
            offline: true,
            error: 'REMOTE_API_NOT_CONFIGURED',
            networkError: true,
            offlineFallback: true,
            service: 'mender-desktop-local-server',
            version: getAppVersionSafe(),
            runtime: 'electron-desktop',
            localServerActive: true,
            serverReachable: false,
            remoteOrigin: remoteApiOrigin,
            customAuthConfigured: false,
            turnConfigured: false,
          })
        );
        return;
      }

      res.writeHead(503, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          ok: false,
          offline: true,
          error: 'NETWORK_UNREACHABLE',
          networkError: true,
          offlineFallback: true,
          localServerActive: true,
          serverReachable: false,
          customAuthConfigured: false,
          remoteOrigin: remoteApiOrigin,
        })
      );
      return;
    }

    const safeRelPath = path.normalize(cleanUrlPath).replace(/^(\.\.[/\\])+/, '');
    let filePath = path.join(distDir, safeRelPath === path.sep ? 'index.html' : safeRelPath);

    if (!filePath.startsWith(distDir)) {
      filePath = path.join(distDir, 'index.html');
    }

    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      filePath = path.join(distDir, 'index.html');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    fs.readFile(filePath, (err, content) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000',
      });
      res.end(content);
    });
  };

  const server = http.createServer(handleRequest);

  return new Promise((resolve, reject) => {
    let idx = 0;
    const tryListen = () => {
      const port = PREFERRED_PORTS[idx];
      const onError = err => {
        if (err && err.code === 'EADDRINUSE' && idx + 1 < PREFERRED_PORTS.length) {
          idx += 1;
          server.removeListener('error', onError);
          tryListen();
        } else {
          reject(err);
        }
      };
      server.once('error', onError);
      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', onError);
        const addr = server.address();
        const boundPort = typeof addr === 'object' && addr ? addr.port : 47831;
        localServer = server;

        // Also mirror on IPv6 loopback (::1) on Windows so http://localhost:<port> connects instantaneously on both stacks
        let v6Settled = false;
        const finishResolve = () => {
          if (v6Settled) return;
          v6Settled = true;
          resolve(`http://localhost:${boundPort}`);
        };
        try {
          const v6 = http.createServer(handleRequest);
          ipv6LocalServer = v6;
          v6.once('error', () => {
            if (ipv6LocalServer === v6) ipv6LocalServer = null;
            finishResolve();
          });
          v6.listen(boundPort, '::1', () => {
            finishResolve();
          });
        } catch {
          finishResolve();
        }
      });
    };
    tryListen();
  });
}

function resolveAppIcon() {
  const resourcesDir = process.resourcesPath || '';
  const candidates = [
    resourcesDir ? path.join(resourcesDir, 'build', 'icon.png') : '',
    resourcesDir ? path.join(resourcesDir, 'app.asar.unpacked', 'build', 'icon.png') : '',
    getAssetPath('build', 'icon.png'),
    getAssetPath('public', 'pwa-512.png'),
    getAssetPath('dist', 'pwa-512.png'),
    resourcesDir ? path.join(resourcesDir, 'build', 'tray-icon.png') : '',
    getAssetPath('build', 'tray-icon.png'),
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const img = nativeImage.createFromPath(p);
      if (!img.isEmpty()) return img;
    }
  }
  return undefined;
}

function createThumbarCircleIcon(r, g, b) {
  if (!nativeImage?.createFromBitmap) return resolveAppIcon();
  const size = 24;
  const buf = Buffer.alloc(size * size * 4);
  const cx = (size - 1) / 2;
  const cy = (size - 1) / 2;
  const outerR = 10.5;
  const innerR = 4.2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const idx = (y * size + x) * 4;
      if (dist <= outerR) {
        const isCenter = dist <= innerR;
        buf[idx] = isCenter ? 255 : b;
        buf[idx + 1] = isCenter ? 255 : g;
        buf[idx + 2] = isCenter ? 255 : r;
        buf[idx + 3] = 255;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function restoreMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function rebuildTrayMenu() {
  if (!tray) return;

  const template = [];
  if (activeCallState.active) {
    template.push(
      {
        label: `Вернуться к звонку (${activeCallState.peerName || 'Собеседник'})`,
        click: () => {
          restoreMainWindow();
          mainWindow?.webContents.send('mender:call-action', { action: 'open_call' });
        },
      },
      {
        label: activeCallState.isAudioMuted ? 'Включить микрофон' : 'Выключить микрофон',
        click: () => {
          mainWindow?.webContents.send('mender:call-action', { action: 'toggle_mute' });
        },
      },
      {
        label: activeCallState.isSpeakerOn ? 'Выключить динамик' : 'Включить динамик',
        click: () => {
          mainWindow?.webContents.send('mender:call-action', { action: 'toggle_speaker' });
        },
      },
      {
        label: 'Завершить звонок',
        click: () => {
          mainWindow?.webContents.send('mender:call-action', { action: 'end_call' });
        },
      },
      { type: 'separator' }
    );
  }

  template.push(
    {
      label: 'Открыть Mender',
      click: restoreMainWindow,
    },
    {
      label: 'Перезагрузить окно',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.reload();
        }
      },
    },
    { type: 'separator' },
    {
      label: 'Выйти из Mender',
      click: () => {
        isQuitting = true;
        if (activeCallState.active && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('mender:call-action', { action: 'app_quitting' });
          setTimeout(() => app.quit(), 180);
        } else {
          app.quit();
        }
      },
    }
  );

  tray.setContextMenu(Menu.buildFromTemplate(template));
  tray.setToolTip(
    activeCallState.active
      ? `Mender — В звонке с ${activeCallState.peerName || 'собеседником'}`
      : 'Mender Desktop'
  );
}

function syncCallPowerSaveBlockers() {
  if (!powerSaveBlocker) return;
  if (activeCallState.active) {
    if (appSuspensionBlockerId === null || !powerSaveBlocker.isStarted(appSuspensionBlockerId)) {
      appSuspensionBlockerId = powerSaveBlocker.start('prevent-app-suspension');
    }
    const wantsDisplayAwake = Boolean(
      (!activeCallState.isVideoMuted || activeCallState.isScreenSharing) &&
        mainWindow &&
        !mainWindow.isDestroyed() &&
        mainWindow.isVisible()
    );
    if (wantsDisplayAwake) {
      if (displaySleepBlockerId === null || !powerSaveBlocker.isStarted(displaySleepBlockerId)) {
        displaySleepBlockerId = powerSaveBlocker.start('prevent-display-sleep');
      }
    } else if (displaySleepBlockerId !== null) {
      try {
        powerSaveBlocker.stop(displaySleepBlockerId);
      } catch {
        // ignore
      }
      displaySleepBlockerId = null;
    }
  } else {
    if (appSuspensionBlockerId !== null) {
      try {
        powerSaveBlocker.stop(appSuspensionBlockerId);
      } catch {
        // ignore
      }
      appSuspensionBlockerId = null;
    }
    if (displaySleepBlockerId !== null) {
      try {
        powerSaveBlocker.stop(displaySleepBlockerId);
      } catch {
        // ignore
      }
      displaySleepBlockerId = null;
    }
  }
}

function syncWindowsThumbarButtons() {
  if (process.platform !== 'win32' || !mainWindow || mainWindow.isDestroyed()) return;
  if (typeof mainWindow.setThumbarButtons !== 'function') return;

  if (!activeCallState.active) {
    try {
      mainWindow.setThumbarButtons([]);
    } catch {
      // ignore
    }
    return;
  }

  try {
    const micIcon = activeCallState.isAudioMuted
      ? createThumbarCircleIcon(239, 68, 68)
      : createThumbarCircleIcon(0, 119, 255);
    const spkIcon = activeCallState.isSpeakerOn
      ? createThumbarCircleIcon(99, 81, 255)
      : createThumbarCircleIcon(113, 123, 140);
    const endIcon = createThumbarCircleIcon(220, 38, 38);

    mainWindow.setThumbarButtons([
      {
        tooltip: activeCallState.isAudioMuted ? 'Включить микрофон' : 'Выключить микрофон',
        icon: micIcon,
        click: () => {
          mainWindow?.webContents.send('mender:call-action', { action: 'toggle_mute' });
        },
      },
      {
        tooltip: activeCallState.isSpeakerOn ? 'Выключить динамик' : 'Включить динамик',
        icon: spkIcon,
        click: () => {
          mainWindow?.webContents.send('mender:call-action', { action: 'toggle_speaker' });
        },
      },
      {
        tooltip: 'Завершить звонок',
        icon: endIcon,
        click: () => {
          mainWindow?.webContents.send('mender:call-action', { action: 'end_call' });
        },
      },
    ]);
  } catch {
    // ignore thumbar errors
  }
}

function syncDesktopCallSystemUi() {
  syncCallPowerSaveBlockers();
  rebuildTrayMenu();
  syncWindowsThumbarButtons();
}

function createTray() {
  if (tray) return;
  const icon = resolveAppIcon();
  if (!icon) return;

  const trayImg = process.platform === 'win32' ? icon.resize({ width: 16, height: 16 }) : icon;
  tray = new Tray(trayImg);
  rebuildTrayMenu();
  tray.on('click', () => {
    restoreMainWindow();
    if (activeCallState.active) {
      mainWindow?.webContents.send('mender:call-action', { action: 'open_call' });
    }
  });
  tray.on('double-click', restoreMainWindow);
}

function configurePermissionsAndScreenCapture() {
  const desktopSession = session.fromPartition(DESKTOP_PARTITION);
  const targets = [desktopSession, session.defaultSession].filter(Boolean);

  for (const s of targets) {
    // Strip Electron/app tokens from Chromium UA so Google OAuth & WebRTC treat Electron as standard Chrome
    const cleanUa = s
      .getUserAgent()
      .replace(/\sElectron\/[^\s]+/gi, '')
      .replace(/\smender-messenger\/[^\s]+/gi, '')
      .replace(/\sMender\/[^\s]+/gi, '');
    if (cleanUa) {
      app.userAgentFallback = cleanUa;
      s.setUserAgent(cleanUa);
    }

    s.setPermissionRequestHandler((_webContents, permission, callback) => {
      const allowed = new Set([
        'media',
        'mediaKeySystem',
        'notifications',
        'fullscreen',
        'clipboard-read',
        'clipboard-sanitized-write',
        'display-capture',
        'pointerLock',
      ]);
      callback(allowed.has(permission));
    });

    if (typeof s.setDisplayMediaRequestHandler === 'function') {
      s.setDisplayMediaRequestHandler(async (request, callback) => {
        try {
          const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
          if (sources.length === 0) {
            callback({});
            return;
          }
          const primarySource =
            sources.find(src => String(src.id || '').startsWith('screen:')) || sources[0];
          const wantsAudio = Boolean(request?.audioRequested);
          if (wantsAudio) {
            try {
              callback({ video: primarySource, audio: 'loopback' });
              return;
            } catch {
              // Fall back to video-only if loopback audio is unsupported
            }
          }
          callback({ video: primarySource });
        } catch {
          callback({});
        }
      });
    }
  }
}

async function createMainWindow() {
  const state = loadWindowState();
  const appIcon = resolveAppIcon();

  mainWindow = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 720,
    minHeight: 500,
    minimizable: true,
    maximizable: true,
    closable: true,
    resizable: true,
    title: 'Mender',
    icon: appIcon,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#F6F7F9',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      partition: DESKTOP_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      backgroundThrottling: false,
    },
  });

  Menu.setApplicationMenu(null);
  if (appIcon) {
    try {
      mainWindow.setIcon(appIcon);
    } catch {
      // ignore on platforms without setIcon support
    }
  }

  if (state.isMaximized) {
    mainWindow.maximize();
  }

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('mender:window-maximized', true);
    saveWindowState(mainWindow);
  });

  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('mender:window-maximized', false);
    saveWindowState(mainWindow);
  });

  mainWindow.on('hide', () => syncCallPowerSaveBlockers());
  mainWindow.on('show', () => syncCallPowerSaveBlockers());
  mainWindow.on('resize', () => saveWindowState(mainWindow));
  mainWindow.on('move', () => saveWindowState(mainWindow));

  mainWindow.on('close', event => {
    saveWindowState(mainWindow);
    if (activeCallState.active && !isQuitting) {
      event.preventDefault();
      mainWindow?.hide();
      if (Notification?.isSupported?.()) {
        try {
          new Notification({
            title: 'Звонок продолжается в фоне',
            body: `Разговор с ${activeCallState.peerName || 'собеседником'} активен. Нажмите на Mender в трее, чтобы вернуться.`,
            icon: resolveAppIcon(),
            silent: true,
          }).show();
        } catch {
          // ignore
        }
      }
      return;
    }
    try {
      session.fromPartition(DESKTOP_PARTITION).flushStorageData();
    } catch {
      // ignore flush error
    }
    isQuitting = true;
  });

  const devServerUrl = (process.env.VITE_DEV_SERVER_URL || '').trim();

  // Never let external links replace the standalone Mender Desktop window
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedLocal =
      (boundLocalOrigin && targetUrl.startsWith(boundLocalOrigin)) ||
      (devServerUrl && targetUrl.startsWith(devServerUrl)) ||
      targetUrl.startsWith('https://accounts.google.com') ||
      targetUrl.includes('firebaseapp.com/__/auth') ||
      targetUrl.includes('web.app/__/auth');
    if (!allowedLocal) {
      event.preventDefault();
      if (/^https?:\/\//i.test(targetUrl)) {
        shell.openExternal(targetUrl).catch(() => {});
      }
    }
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode === -3) return;
    const html = `<!doctype html><html lang="ru"><body style="font-family:system-ui,sans-serif;background:#F7F9FC;color:#18191C;display:flex;align-items:center;justify-content:center;height:100vh;margin:0"><div style="background:#fff;border:1px solid #ECEFF4;border-radius:20px;padding:28px;max-width:420px;text-align:center;box-shadow:0 8px 30px rgba(0,0,0,0.06)"><div style="width:48px;height:48px;border-radius:14px;background:#0077FF;color:#fff;font-weight:800;font-size:22px;display:inline-flex;align-items:center;justify-content:center;margin-bottom:14px">M</div><h2 style="margin:0 0 8px;font-size:18px">Не удалось загрузить Mender Desktop</h2><p style="margin:0 0 18px;font-size:13px;color:#626D7A">${String(errorDescription || errorCode)} (${String(validatedURL || '')})</p><button onclick="location.reload()" style="background:#0077FF;color:#fff;border:none;border-radius:12px;padding:10px 18px;font-weight:600;cursor:pointer">Повторить запуск</button></div></body></html>`;
    mainWindow?.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {});
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    const isAuthPopup =
      url === '' ||
      url === 'about:blank' ||
      url.startsWith('https://accounts.google.com') ||
      url.startsWith('https://accounts.youtube.com') ||
      url.includes('firebaseapp.com/__/auth') ||
      url.includes('web.app/__/auth') ||
      url.startsWith('http://localhost:') ||
      (currentRemoteOrigin && url.startsWith(currentRemoteOrigin));

    if (isAuthPopup) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          parent: mainWindow || undefined,
          width: 520,
          height: 660,
          center: true,
          autoHideMenuBar: true,
          webPreferences: {
            partition: DESKTOP_PARTITION,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
          },
        },
      };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  if (devServerUrl) {
    boundLocalOrigin = devServerUrl.replace(/\/+$/, '');
    await mainWindow.loadURL(devServerUrl);
  } else {
    const distDir = getAssetPath('dist');
    const serverUrl = await startLocalDistServer(distDir);
    boundLocalOrigin = serverUrl;
    await mainWindow.loadURL(serverUrl);
  }
}

async function stopLocalDistServer() {
  const closeServer = srv =>
    new Promise(resolve => {
      if (!srv) return resolve();
      try {
        srv.close(() => resolve());
        if (typeof srv.closeAllConnections === 'function') {
          srv.closeAllConnections();
        }
      } catch {
        resolve();
      }
    });
  await Promise.all([closeServer(localServer), closeServer(ipv6LocalServer)]);
  localServer = null;
  ipv6LocalServer = null;
  await new Promise(resolve => setImmediate(resolve));
}

if (isElectronRuntime) {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.on('before-quit', () => {
    isQuitting = true;
    activeCallState = { ...activeCallState, active: false };
    syncCallPowerSaveBlockers();
    try {
      session.fromPartition(DESKTOP_PARTITION).flushStorageData();
    } catch {
      // ignore
    }
    void stopLocalDistServer();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow();
    } else if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // IPC handlers for Mender Desktop UI
  ipcMain.handle('mender:get-app-info', () => ({
    version: app.getVersion(),
    name: app.getName(),
    platform: process.platform,
    arch: process.arch,
    userDataPath: app.getPath('userData'),
    isPackaged: app.isPackaged,
    remoteOrigin: currentRemoteOrigin,
    localOrigin: boundLocalOrigin,
  }));

  ipcMain.handle('mender:get-remote-origin', () => currentRemoteOrigin);

  ipcMain.handle('mender:set-remote-origin', async (_event, nextOrigin) => {
    const saved = saveDesktopConfigOrigin(nextOrigin);
    return probeRemoteNetwork(saved);
  });

  ipcMain.handle('mender:check-network', async () => {
    return probeRemoteNetwork(currentRemoteOrigin);
  });

  ipcMain.handle('mender:apply-network-profile', async (_event, payload) => {
    return applyElectronNetworkProfile(payload || {});
  });

  ipcMain.handle('mender:google-oauth-popup', () => {
    return new Promise(resolve => {
      const targetOrigin =
        normalizeRemoteOrigin(currentRemoteOrigin)?.startsWith('https://')
          ? normalizeRemoteOrigin(currentRemoteOrigin)
          : DEFAULT_REMOTE_ORIGIN;
      const bridgeUrl = `${targetOrigin}/?mender_desktop_oauth=1`;
      let settled = false;
      const finish = payload => {
        if (settled) return;
        settled = true;
        resolve(payload);
        try {
          if (oauthWin && !oauthWin.isDestroyed()) {
            oauthWin.close();
          }
        } catch {
          // ignore
        }
      };

      const oauthWin = new BrowserWindow({
        parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
        modal: false,
        width: 520,
        height: 680,
        center: true,
        autoHideMenuBar: true,
        title: 'Вход через Google — Mender',
        icon: resolveAppIcon(),
        backgroundColor: '#F6F7F9',
        webPreferences: {
          partition: DESKTOP_PARTITION,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
        },
      });

      oauthWin.setMenuBarVisibility(false);

      const tryHandleResultUrl = rawUrl => {
        if (!rawUrl || !rawUrl.startsWith(`${targetOrigin}/__mender_desktop_oauth_result`)) {
          return false;
        }
        try {
          const parsed = new URL(rawUrl);
          const hashParams = new URLSearchParams((parsed.hash || '').replace(/^#/, ''));
          const queryParams = parsed.searchParams;
          const cancelled =
            hashParams.get('cancelled') === '1' || queryParams.get('cancelled') === '1';
          const idToken = hashParams.get('idToken') || queryParams.get('idToken') || '';
          const accessToken =
            hashParams.get('accessToken') || queryParams.get('accessToken') || '';
          const errMsg = hashParams.get('error') || queryParams.get('error') || '';
          if (cancelled) {
            finish({ cancelled: true });
          } else if (idToken || accessToken) {
            finish({ idToken, accessToken });
          } else {
            finish({ error: errMsg || 'GOOGLE_TOKEN_MISSING' });
          }
        } catch {
          finish({ error: 'INVALID_OAUTH_RESULT' });
        }
        return true;
      };

      oauthWin.webContents.setWindowOpenHandler(({ url }) => {
        const allowedPopup =
          url === '' ||
          url === 'about:blank' ||
          url.startsWith('https://accounts.google.com') ||
          url.startsWith('https://accounts.youtube.com') ||
          url.includes('firebaseapp.com/__/auth') ||
          url.includes('web.app/__/auth') ||
          url.startsWith(targetOrigin);
        if (allowedPopup) {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              parent: oauthWin,
              width: 500,
              height: 660,
              center: true,
              autoHideMenuBar: true,
              webPreferences: {
                partition: DESKTOP_PARTITION,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: false,
              },
            },
          };
        }
        return { action: 'deny' };
      });

      oauthWin.webContents.on('will-navigate', (event, url) => {
        if (tryHandleResultUrl(url)) {
          event.preventDefault();
        }
      });

      oauthWin.webContents.on('will-redirect', (event, url) => {
        if (tryHandleResultUrl(url)) {
          event.preventDefault();
        }
      });

      oauthWin.webContents.on('did-navigate', (_event, url) => {
        tryHandleResultUrl(url);
      });

      oauthWin.webContents.on('did-finish-load', () => {
        const currentUrl = oauthWin.webContents.getURL();
        if (tryHandleResultUrl(currentUrl)) return;
        if (currentUrl.startsWith(`${targetOrigin}/?mender_desktop_oauth=1`)) {
          setTimeout(() => {
            if (settled || oauthWin.isDestroyed()) return;
            oauthWin.webContents
              .executeJavaScript('Boolean(window.__MENDER_DESKTOP_OAUTH_ACTIVE)')
              .then(active => {
                if (!active && !settled) {
                  finish({ error: 'WEB_BRIDGE_NOT_DEPLOYED', targetOrigin });
                }
              })
              .catch(() => {});
          }, 450);
        }
      });

      oauthWin.webContents.on(
        'did-fail-load',
        (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
          if (!isMainFrame || errorCode === -3) return;
          finish({ error: `REMOTE_UNREACHABLE: ${errorDescription || errorCode}` });
        }
      );

      oauthWin.on('closed', () => {
        if (!settled) {
          settled = true;
          resolve({ cancelled: true });
        }
      });

      oauthWin.loadURL(bridgeUrl).catch(err => {
        finish({ error: err?.message || 'REMOTE_UNREACHABLE' });
      });
    });
  });

  ipcMain.handle('mender:window-minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('mender:window-hide-to-tray', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      saveWindowState(mainWindow);
      mainWindow.hide();
    }
  });

  ipcMain.handle('mender:window-toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle('mender:window-close', () => {
    if (activeCallState.active && mainWindow && !mainWindow.isDestroyed()) {
      saveWindowState(mainWindow);
      mainWindow.hide();
      return;
    }
    isQuitting = true;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
    }
    app.quit();
  });

  ipcMain.handle('mender:app-quit', () => {
    if (activeCallState.active && mainWindow && !mainWindow.isDestroyed()) {
      saveWindowState(mainWindow);
      mainWindow.hide();
      return;
    }
    isQuitting = true;
    app.quit();
  });

  ipcMain.handle('mender:call-update-state', (_event, nextState) => {
    if (!nextState || typeof nextState !== 'object') return false;
    activeCallState = {
      ...activeCallState,
      active: Boolean(nextState.active),
      callId: String(nextState.callId || ''),
      peerName: String(nextState.peerName || 'Собеседник').slice(0, 80),
      callType: nextState.callType === 'video' ? 'video' : 'audio',
      status: String(nextState.status || 'idle'),
      statusText: String(nextState.statusText || ''),
      isAudioMuted: Boolean(nextState.isAudioMuted),
      isVideoMuted: Boolean(nextState.isVideoMuted),
      isSpeakerOn: nextState.isSpeakerOn !== false,
      isScreenSharing: Boolean(nextState.isScreenSharing),
      startedAtMs: Number(nextState.startedAtMs || 0),
    };
    syncDesktopCallSystemUi();
    return true;
  });

  ipcMain.handle('mender:call-clear-state', () => {
    activeCallState = {
      ...activeCallState,
      active: false,
      callId: '',
      status: 'idle',
      startedAtMs: 0,
    };
    syncDesktopCallSystemUi();
    return true;
  });

  ipcMain.handle('mender:window-is-maximized', () => {
    return Boolean(mainWindow?.isMaximized());
  });

  ipcMain.handle('mender:show-notification', (_event, payload) => {
    if (!Notification.isSupported()) return false;
    try {
      const targetChatId = typeof payload?.chatId === 'string' ? payload.chatId : '';
      const note = new Notification({
        title: String(payload?.title || 'Mender').slice(0, 100),
        body: String(payload?.body || '').slice(0, 300),
        icon: resolveAppIcon(),
        silent: Boolean(payload?.silent),
      });
      note.on('click', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
          if (targetChatId) {
            mainWindow.webContents.send('mender:notification-click', { chatId: targetChatId });
          }
        }
      });
      note.show();
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle('mender:save-media-to-disk', async (_event, payload) => {
    if (!mainWindow || mainWindow.isDestroyed()) return { saved: false };
    const suggestedName = String(payload?.filename || 'mender-media').replace(/[<>:"/\\|?*]+/g, '_');
    const bytes = payload?.bytes;
    const dataUrl = payload?.dataUrl;

    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Сохранить файл на компьютер',
      defaultPath: path.join(app.getPath('downloads'), suggestedName),
    });
    if (canceled || !filePath) return { saved: false };

    try {
      if (Array.isArray(bytes) || bytes instanceof Uint8Array) {
        fs.writeFileSync(filePath, Buffer.from(bytes));
        return { saved: true, filePath };
      }
      if (typeof dataUrl === 'string' && dataUrl.includes(',')) {
        const base64Part = dataUrl.split(',')[1] || '';
        fs.writeFileSync(filePath, Buffer.from(base64Part, 'base64'));
        return { saved: true, filePath };
      }
      return { saved: false };
    } catch (err) {
      return { saved: false, error: err?.message || 'Write failed' };
    }
  });

  ipcMain.handle('mender:open-external', (_event, url) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      return shell.openExternal(url).then(() => true).catch(() => false);
    }
    return false;
  });

  ipcMain.on('mender:kv-read-sync', event => {
    try {
      const file = getDesktopKvFile();
      if (!fs.existsSync(file)) {
        event.returnValue = null;
        return;
      }
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      event.returnValue = parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      event.returnValue = null;
    }
  });

  ipcMain.handle('mender:kv-sync-all', (_event, payload) => {
    try {
      if (!payload || typeof payload !== 'object') return false;
      const clean = {};
      for (const [k, v] of Object.entries(payload)) {
        if (typeof k === 'string' && k.startsWith('mender_') && typeof v === 'string') {
          clean[k] = v;
        }
      }
      fs.writeFileSync(getDesktopKvFile(), JSON.stringify(clean), 'utf8');
      return true;
    } catch {
      return false;
    }
  });

  app.whenReady().then(async () => {
    currentRemoteOrigin = loadDesktopConfigOrigin();
    const savedNetCfg = readDesktopConfigObject();
    if (savedNetCfg.proxyRules || savedNetCfg.dnsServer) {
      await applyElectronNetworkProfile({
        proxyRules: savedNetCfg.proxyRules || '',
        dnsServer: savedNetCfg.dnsServer || '',
      }).catch(() => {});
    }
    configurePermissionsAndScreenCapture();
    createTray();
    await createMainWindow();

    if (powerMonitor) {
      for (const evtName of ['lock-screen', 'unlock-screen', 'suspend', 'resume']) {
        powerMonitor.on(evtName, () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('mender:power-event', { event: evtName });
          }
        });
      }
    }
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    DEFAULT_REMOTE_ORIGIN,
    startLocalDistServer,
    stopLocalDistServer,
    proxyRemoteApi,
    probeRemoteNetwork,
    normalizeRemoteOrigin,
    getRemoteOrigin: () => currentRemoteOrigin,
    setRemoteOrigin: nextOrigin => {
      currentRemoteOrigin = normalizeRemoteOrigin(nextOrigin);
      return currentRemoteOrigin;
    },
  };
}
