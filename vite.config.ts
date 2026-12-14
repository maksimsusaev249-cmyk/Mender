import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import {handleApiRequest} from './server/apiRouter.js';
import type {ServerEnv} from './server/firebaseAdminRest.js';

export default defineConfig(({mode}) => {
  const loadedEnv = loadEnv(mode, process.cwd(), '');
  const getServerEnv = (): ServerEnv =>
    ({
      ...loadedEnv,
      ...(process.env as Record<string, string | undefined>),
    }) as ServerEnv;

  let cachedExeMeta: { path: string; size: number; mtimeMs: number; sha256: string } | null = null;

  let pkgVersion = '8.0.0';
  const projectRoot = import.meta.dirname || process.cwd();
  try {
    const pkgRaw = JSON.parse(fs.readFileSync(path.resolve(projectRoot, 'package.json'), 'utf8'));
    if (pkgRaw?.version) pkgVersion = String(pkgRaw.version);
  } catch {
    // fallback to 8.0.0
  }
  const setupExeName = `Mender-Setup-${pkgVersion}-x64.exe`;

  const findWindowsExe = (): string | null => {
    const releaseDir = path.resolve(projectRoot, 'release');
    const candidates = [
      path.join(releaseDir, setupExeName),
      path.join(releaseDir, `Mender-${pkgVersion}-x64.exe`),
    ];
    const direct = candidates.find(p => fs.existsSync(p) && fs.statSync(p).size > 1024 * 1024);
    if (direct) return direct;
    if (fs.existsSync(releaseDir)) {
      const anyExe = fs
        .readdirSync(releaseDir)
        .find(
          name =>
            name.toLowerCase().endsWith('.exe') &&
            fs.statSync(path.join(releaseDir, name)).size > 1024 * 1024
        );
      if (anyExe) return path.join(releaseDir, anyExe);
    }
    return null;
  };

  const getWindowsExeMeta = async () => {
    const exePath = findWindowsExe();
    if (!exePath) return null;
    const stat = fs.statSync(exePath);
    if (
      cachedExeMeta &&
      cachedExeMeta.path === exePath &&
      cachedExeMeta.size === stat.size &&
      cachedExeMeta.mtimeMs === stat.mtimeMs
    ) {
      return cachedExeMeta;
    }
    const sha256 = await new Promise<string>((resolve, reject) => {
      const hash = crypto.createHash('sha256');
      const stream = fs.createReadStream(exePath);
      stream.on('data', chunk => hash.update(chunk));
      stream.on('end', () => resolve(hash.digest('hex')));
      stream.on('error', reject);
    });
    cachedExeMeta = { path: exePath, size: stat.size, mtimeMs: stat.mtimeMs, sha256 };
    return cachedExeMeta;
  };

  const apiMiddleware = async (req: any, res: any, next: () => void) => {
    if (!req.url || !req.url.startsWith('/api/')) {
      return next();
    }
    try {
      const host = req.headers.host || 'localhost:3000';
      const fullUrl = new URL(req.url, `http://${host}`);
      const chunks: Buffer[] = [];
      if (req.method && !['GET', 'HEAD'].includes(req.method.toUpperCase())) {
        await new Promise<void>((resolve, reject) => {
          req.on('data', (c: Buffer | Uint8Array | string) => chunks.push(Buffer.from(c)));
          req.on('end', resolve);
          req.on('error', reject);
        });
      }
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') headers.set(k, v);
        else if (Array.isArray(v)) headers.set(k, v.join(', '));
      }
      const webReq = new Request(fullUrl.toString(), {
        method: req.method || 'GET',
        headers,
        body: chunks.length > 0 ? Buffer.concat(chunks) : undefined,
      });
      const webRes = await handleApiRequest(webReq, getServerEnv());
      res.statusCode = webRes.status;
      webRes.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });
      const buf = Buffer.from(await webRes.arrayBuffer());
      res.end(buf);
    } catch (err: any) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({error: err?.message || 'API error'}));
    }
  };

  const windowsExeMiddleware = async (req: any, res: any, next: () => void) => {
    const fullUrl = req.url || '';
    const reqPath = fullUrl.split('?')[0];

    if (reqPath === '/api/desktop-installer/meta') {
      const meta = await getWindowsExeMeta();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      if (!meta) {
        res.statusCode = 404;
        res.end(JSON.stringify({ available: false, error: 'WINDOWS_EXE_NOT_BUILT' }));
        return;
      }
      res.statusCode = 200;
      res.end(
        JSON.stringify({
          available: true,
          filename: setupExeName,
          size: meta.size,
          sha256: meta.sha256,
          chunkSize: 2 * 1024 * 1024,
        })
      );
      return;
    }

    if (reqPath === '/api/desktop-installer/chunk') {
      const targetExe = findWindowsExe();
      if (!targetExe) {
        res.statusCode = 404;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: 'WINDOWS_EXE_NOT_BUILT' }));
        return;
      }
      const stat = fs.statSync(targetExe);
      const parsed = new URL(fullUrl, 'http://localhost');
      const offset = Math.max(0, Number(parsed.searchParams.get('offset') || 0));
      const reqLength = Number(parsed.searchParams.get('length') || 2 * 1024 * 1024);
      const maxChunk = 8 * 1024 * 1024;
      const safeLength = Math.min(Math.max(1, reqLength), maxChunk);
      if (!Number.isFinite(offset) || offset >= stat.size) {
        res.statusCode = 416;
        res.end();
        return;
      }
      const end = Math.min(stat.size - 1, offset + safeLength - 1);
      const chunkLen = end - offset + 1;
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(chunkLen));
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Chunk-Range', `${offset}-${end}/${stat.size}`);
      fs.createReadStream(targetExe, { start: offset, end }).pipe(res);
      return;
    }

    if (reqPath !== `/${setupExeName}`) {
      return next();
    }

    const targetExe = findWindowsExe();
    if (!targetExe) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify({error: 'WINDOWS_EXE_NOT_BUILT'}));
      return;
    }
    const stat = fs.statSync(targetExe);
    const rangeHeader = typeof req.headers?.range === 'string' ? req.headers.range : '';
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');

    if (rangeHeader && /^bytes=\d+-\d*$/i.test(rangeHeader)) {
      const [startStr, endStr] = rangeHeader.replace(/^bytes=/i, '').split('-');
      const start = Math.max(0, Number(startStr));
      const end = endStr ? Math.min(stat.size - 1, Number(endStr)) : stat.size - 1;
      if (start <= end && start < stat.size) {
        const chunkLen = end - start + 1;
        res.statusCode = 206;
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', String(chunkLen));
        if ((req.method || 'GET').toUpperCase() === 'HEAD') {
          res.end();
          return;
        }
        fs.createReadStream(targetExe, { start, end }).pipe(res);
        return;
      }
    }

    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/vnd.microsoft.portable-executable');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${setupExeName}"`);
    if ((req.method || 'GET').toUpperCase() === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(targetExe).pipe(res);
  };

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'mender-api-dev-middleware',
        configureServer(server) {
          server.middlewares.use(windowsExeMiddleware);
          server.middlewares.use(apiMiddleware);
        },
        configurePreviewServer(server) {
          server.middlewares.use(windowsExeMiddleware);
          server.middlewares.use(apiMiddleware);
        },
      },
      {
        name: 'mender-compact-apk-cleanup',
        closeBundle() {
          // Исключаем временные медиа-вложения чата (public/assets/aistudio) из итоговой сборки dist/,
          // чтобы сборка и APK-пакет весили ~1.8 МБ (строго меньше 20 МБ).
          const aistudioAssetsDir = path.resolve(projectRoot, 'dist/assets/aistudio');
          if (fs.existsSync(aistudioAssetsDir)) {
            fs.rmSync(aistudioAssetsDir, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      sourcemap: false,
      minify: 'esbuild',
      cssMinify: true,
      target: 'es2020',
      chunkSizeWarningLimit: 600,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/firebase')) {
              return 'vendor-firebase';
            }
            if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/lucide-react') || id.includes('node_modules/motion')) {
              return 'vendor-ui';
            }
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(projectRoot, '.'),
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
    preview: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
    },
  };
});

