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
 * android:versionCode="11"
 * android:versionName="7.6.0-lite"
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

function createSolidBrandPng(size) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowLen = 1 + size * 3;
  const raw = Buffer.alloc(rowLen * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * rowLen;
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 3;
      raw[px] = 0x00;
      raw[px + 1] = 0x77;
      raw[px + 2] = 0xff;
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

for (const [iconName, dim] of [
  ['pwa-192.png', 192],
  ['pwa-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  const pngBuf = createSolidBrandPng(dim);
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
  version: '7.6.0-lite',
  buildNumber: 11,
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

console.log(`✅ Ресурсы Android Capacitor и apk-build-info.json обновлены (v7.6.0-lite, Build #11).`);
