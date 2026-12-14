import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distDir = path.join(rootDir, 'dist');
const publicDir = path.join(rootDir, 'public');
const androidDir = path.join(rootDir, 'android');

/**
 * Скрипт подготовки ресурсов Mender Android (Capacitor + Gradle) и PWA иконок.
 * Больше НЕ создаёт фальшивый ZIP-архив с 8-байтным classes.dex!
 * Настоящий установочный APK компилируется через Android SDK / Gradle:
 *   cd android && ./gradlew assembleDebug
 * или автоматически через GitHub Actions (.github/workflows/build-android-apk.yml).
 *
 * Синхронизация версий манифеста:
 * android:versionCode="13"
 * android:versionName="8.0.0-lite"
 */

function crc32(buf) {
  let crc = -1;
  for (let i = 0; i < buf.length; i++) {
    crc = (crc >>> 8) ^ crcTable[(crc ^ buf[i]) & 0xff];
  }
  return (crc ^ -1) >>> 0;
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function createPngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  let t = lenSq > 0 ? (wx * vx + wy * vy) / lenSq : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  return Math.hypot(px - cx, py - cy);
}

function roundedRectSdf(x, y, size, radius) {
  const cx = x - size / 2;
  const cy = y - size / 2;
  const half = size / 2 - radius;
  const qx = Math.abs(cx) - half;
  const qy = Math.abs(cy) - half;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function createMenderBrandPng(size, opaqueBackground = false) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const scale = size / 512;
  const cornerRadius = 128 * scale;
  const strokeHalf = 24 * scale;
  const pts = [
    [128 * scale, 384 * scale, 128 * scale, 128 * scale],
    [128 * scale, 128 * scale, 256 * scale, 280 * scale],
    [256 * scale, 280 * scale, 384 * scale, 128 * scale],
    [384 * scale, 128 * scale, 384 * scale, 384 * scale],
  ];
  const aa = 0.85;

  const rowLen = 1 + size * 4;
  const raw = Buffer.alloc(rowLen * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const pxPos = x + 0.5;
      const pyPos = y + 0.5;
      const bgAlpha = opaqueBackground
        ? 1
        : Math.max(0, Math.min(1, 0.5 - roundedRectSdf(pxPos, pyPos, size, cornerRadius) / aa));

      let minM = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const d = distToSegment(pxPos, pyPos, pts[i][0], pts[i][1], pts[i][2], pts[i][3]);
        if (d < minM) minM = d;
      }
      const mAlpha = Math.max(0, Math.min(1, 0.5 - (minM - strokeHalf) / aa)) * bgAlpha;

      const px = rowStart + 1 + x * 4;
      raw[px] = Math.round(0 * (1 - mAlpha) + 255 * mAlpha);
      raw[px + 1] = Math.round(119 * (1 - mAlpha) + 255 * mAlpha);
      raw[px + 2] = Math.round(255 * (1 - mAlpha) + 255 * mAlpha);
      raw[px + 3] = Math.round(bgAlpha * 255);
    }
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    createPngChunk('IHDR', ihdr),
    createPngChunk('IDAT', idat),
    createPngChunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const [iconName, dim, opaque] of [
  ['pwa-192.png', 192, false],
  ['pwa-512.png', 512, false],
  ['apple-touch-icon.png', 180, true],
]) {
  const pngBuf = createMenderBrandPng(dim, opaque);
  fs.writeFileSync(path.join(publicDir, iconName), pngBuf);
  if (fs.existsSync(distDir)) {
    fs.writeFileSync(path.join(distDir, iconName), pngBuf);
  }
}

function countFilesRecursively(dir) {
  if (!fs.existsSync(dir)) return { count: 0, bytes: 0 };
  let count = 0;
  let bytes = 0;
  for (const item of fs.readdirSync(dir)) {
    const fullPath = path.join(dir, item);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      const sub = countFilesRecursively(fullPath);
      count += sub.count;
      bytes += sub.bytes;
    } else {
      count += 1;
      bytes += stat.size;
    }
  }
  return { count, bytes };
}

// Если папка android/ существует и собран dist/, синхронизируем Capacitor Android проект
if (fs.existsSync(androidDir) && fs.existsSync(distDir)) {
  try {
    execSync('npx cap sync android', { cwd: rootDir, stdio: 'inherit' });
  } catch (err) {
    console.warn('Предупреждение npx cap sync android:', err?.message || err);
  }
}

// Если Gradle уже собрал настоящий APK (локально в Android Studio или в CI), копируем его в public/ и dist/
const gradleApkCandidates = [
  path.join(androidDir, 'app/build/outputs/apk/release/app-release.apk'),
  path.join(androidDir, 'app/build/outputs/apk/debug/app-debug.apk'),
];
let realGradleApkPath = null;
for (const candidate of gradleApkCandidates) {
  if (fs.existsSync(candidate)) {
    realGradleApkPath = candidate;
    break;
  }
}

if (realGradleApkPath) {
  const outPublicApk = path.join(publicDir, 'Mender-Lite-Android.apk');
  fs.copyFileSync(realGradleApkPath, outPublicApk);
  if (fs.existsSync(distDir)) {
    fs.copyFileSync(realGradleApkPath, path.join(distDir, 'Mender-Lite-Android.apk'));
  }
  console.log(`✅ Скопирован настоящий скомпилированный Gradle APK: ${realGradleApkPath}`);
}

const distStats = countFilesRecursively(distDir);
const sizeBytes = realGradleApkPath ? fs.statSync(realGradleApkPath).size : distStats.bytes;
const sizeMB = Number((sizeBytes / (1024 * 1024)).toFixed(2));

const buildInfo = {
  fileName: 'Mender-Lite-Android.apk',
  version: '8.0.0-lite',
  buildNumber: 13,
  architecture: 'Capacitor 8 + Android Gradle (minSdk 24 / targetSdk 34)',
  realApkCompiled: Boolean(realGradleApkPath),
  gradleProjectReady: fs.existsSync(androidDir),
  sizeBytes,
  sizeKB: Math.round(sizeBytes / 1024),
  sizeMB,
  maxLimitMB: 20,
  filesBundled: distStats.count,
  builtAt: new Date().toISOString(),
};

fs.writeFileSync(path.join(publicDir, 'apk-build-info.json'), JSON.stringify(buildInfo, null, 2));
if (fs.existsSync(distDir)) {
  fs.writeFileSync(path.join(distDir, 'apk-build-info.json'), JSON.stringify(buildInfo, null, 2));
}

console.log(`✅ Ресурсы Android Capacitor и apk-build-info.json обновлены (v8.0.0-lite, Build #13).`);
