import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = process.cwd();
const buildDir = path.join(root, 'build');
fs.mkdirSync(buildDir, { recursive: true });

// 1. Copy public/pwa-512.png -> build/icon.png for electron-builder & tray fallback
const pwa512Path = path.join(root, 'public', 'pwa-512.png');
const pwa192Path = path.join(root, 'public', 'pwa-192.png');
const buildIconPng = path.join(buildDir, 'icon.png');
const buildTrayPng = path.join(buildDir, 'tray-icon.png');

if (fs.existsSync(pwa512Path)) {
  fs.copyFileSync(pwa512Path, buildIconPng);
}
if (fs.existsSync(pwa192Path)) {
  fs.copyFileSync(pwa192Path, buildTrayPng);
} else if (fs.existsSync(pwa512Path)) {
  fs.copyFileSync(pwa512Path, buildTrayPng);
}

/**
 * Pure-Node SDF rasterizer for Mender icon (matches public/icon.svg:
 * rounded rect rx=128/512 fill #0077FF, thick white 'M' path with round caps/joins).
 * Produces crisp 32-bit BGRA BMP DIB entries for Windows .ico compatibility
 * with NSIS, rcedit, electron-builder, and Windows 10/11 Explorer.
 */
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

function rasterizeMenderRgba(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = size / 512;
  const cornerRadius = 128 * scale;
  const strokeHalf = 24 * scale; // stroke-width 48 -> radius 24

  // M path points in scaled pixel space: (128,384) -> (128,128) -> (256,280) -> (384,128) -> (384,384)
  const pts = [
    [128 * scale, 384 * scale, 128 * scale, 128 * scale],
    [128 * scale, 128 * scale, 256 * scale, 280 * scale],
    [256 * scale, 280 * scale, 384 * scale, 128 * scale],
    [384 * scale, 128 * scale, 384 * scale, 384 * scale],
  ];

  const aa = 0.85;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const bgDist = roundedRectSdf(px, py, size, cornerRadius);
      const bgAlpha = Math.max(0, Math.min(1, 0.5 - bgDist / aa));

      let minM = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const d = distToSegment(px, py, pts[i][0], pts[i][1], pts[i][2], pts[i][3]);
        if (d < minM) minM = d;
      }
      const mDist = minM - strokeHalf;
      const mAlpha = Math.max(0, Math.min(1, 0.5 - mDist / aa)) * bgAlpha;

      // #0077FF base blended with #FFFFFF M stroke
      const r = Math.round(0 * (1 - mAlpha) + 255 * mAlpha);
      const g = Math.round(119 * (1 - mAlpha) + 255 * mAlpha);
      const b = Math.round(255 * (1 - mAlpha) + 255 * mAlpha);
      const a = Math.round(bgAlpha * 255);

      const offset = (y * size + x) * 4;
      rgba[offset] = r;
      rgba[offset + 1] = g;
      rgba[offset + 2] = b;
      rgba[offset + 3] = a;
    }
  }
  return rgba;
}

function createBmpDibFromRgba(size, rgba) {
  // BITMAPINFOHEADER (40 bytes) + bottom-up BGRA pixels + AND mask (1bpp, aligned to 32-bit rows)
  const headerSize = 40;
  const pixelBytes = size * size * 4;
  const andRowBytes = Math.ceil(size / 32) * 4;
  const andBytes = andRowBytes * size;
  const dib = Buffer.alloc(headerSize + pixelBytes + andBytes, 0);

  dib.writeUInt32LE(headerSize, 0); // biSize
  dib.writeInt32LE(size, 4); // biWidth
  dib.writeInt32LE(size * 2, 8); // biHeight (color + mask)
  dib.writeUInt16LE(1, 12); // biPlanes
  dib.writeUInt16LE(32, 14); // biBitCount
  dib.writeUInt32LE(0, 16); // biCompression (BI_RGB)
  dib.writeUInt32LE(pixelBytes + andBytes, 20); // biSizeImage

  for (let y = 0; y < size; y++) {
    const srcRow = size - 1 - y; // BMP is bottom-up
    for (let x = 0; x < size; x++) {
      const srcIdx = (srcRow * size + x) * 4;
      const dstIdx = headerSize + (y * size + x) * 4;
      dib[dstIdx] = rgba[srcIdx + 2]; // B
      dib[dstIdx + 1] = rgba[srcIdx + 1]; // G
      dib[dstIdx + 2] = rgba[srcIdx]; // R
      dib[dstIdx + 3] = rgba[srcIdx + 3]; // A
    }
  }
  return dib;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function createPngFromRgba(size, rgba) {
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildIcoFile() {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const entries = sizes.map(size => {
    const rgba = rasterizeMenderRgba(size);
    // 256px entry encoded as PNG (standard Vista+/Win10/11), smaller sizes as 32-bit BGRA BMP DIB
    const data = size === 256 ? createPngFromRgba(size, rgba) : createBmpDibFromRgba(size, rgba);
    return { size, data };
  });

  const headerSize = 6;
  const dirEntrySize = 16;
  const totalDirSize = dirEntrySize * entries.length;
  let offset = headerSize + totalDirSize;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // Reserved
  header.writeUInt16LE(1, 2); // Type = 1 (ICO)
  header.writeUInt16LE(entries.length, 4);

  const dirBuffers = [];
  const dataBuffers = [];

  for (const entry of entries) {
    const dir = Buffer.alloc(dirEntrySize);
    dir[0] = entry.size >= 256 ? 0 : entry.size;
    dir[1] = entry.size >= 256 ? 0 : entry.size;
    dir[2] = 0; // Color count
    dir[3] = 0; // Reserved
    dir.writeUInt16LE(1, 4); // Planes
    dir.writeUInt16LE(32, 6); // Bit count
    dir.writeUInt32LE(entry.data.length, 8);
    dir.writeUInt32LE(offset, 12);
    offset += entry.data.length;
    dirBuffers.push(dir);
    dataBuffers.push(entry.data);
  }

  return Buffer.concat([header, ...dirBuffers, ...dataBuffers]);
}

const icoPath = path.join(buildDir, 'icon.ico');
fs.writeFileSync(icoPath, buildIcoFile());

// Ensure fallback icon.png exists even if public/pwa-512.png were ever absent
if (!fs.existsSync(buildIconPng)) {
  fs.writeFileSync(buildIconPng, createPngFromRgba(512, rasterizeMenderRgba(512)));
}
if (!fs.existsSync(buildTrayPng)) {
  fs.writeFileSync(buildTrayPng, createPngFromRgba(64, rasterizeMenderRgba(64)));
}

console.log(`Generated Desktop assets: ${icoPath} (${fs.statSync(icoPath).size} bytes), ${buildIconPng}`);
