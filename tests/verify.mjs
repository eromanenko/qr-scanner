import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { getSafeHttpUrl } from '../shared/url-utils.js';
import { decodeImageData } from '../shared/qr-decoder.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function logPass(name) {
  console.log(`PASS  ${name}`);
}

// ---------------------------------------------------------------------------
// 1. Validate manifest.json and referenced files
// ---------------------------------------------------------------------------
function verifyManifest() {
  const manifestPath = path.join(ROOT, 'manifest.json');
  assert.ok(fs.existsSync(manifestPath), 'manifest.json must exist');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.manifest_version, 3, 'manifest_version must be 3');
  assert.ok(manifest.name && manifest.version, 'name and version are required');

  const requiredFiles = new Set([
    ...Object.values(manifest.icons || {}),
    ...Object.values(manifest.action?.default_icon || {}),
    manifest.action?.default_popup,
    manifest.background?.service_worker,
    'content/result-overlay.js',
    'camera-permission/permission.html',
    'camera-permission/permission.js',
    'shared/qr-decoder.js',
    'shared/url-utils.js',
    'vendor/jsQR.js',
  ]);

  for (const rel of requiredFiles) {
    assert.ok(rel, 'Manifest contains an empty file reference');
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing referenced file: ${rel}`);
    const stat = fs.statSync(full);
    assert.ok(stat.size > 0, `Referenced file is empty: ${rel}`);
  }

  for (const perm of ['contextMenus', 'storage', 'activeTab', 'scripting']) {
    assert.ok(manifest.permissions?.includes(perm), `Missing permission: ${perm}`);
  }
  assert.ok(manifest.host_permissions?.includes('<all_urls>'), 'Missing <all_urls> host permission');

  logPass('manifest.json schema and asset existence');
}

// ---------------------------------------------------------------------------
// 2. Run `node --check` on every JS file
// ---------------------------------------------------------------------------
function verifySyntax() {
  const jsFiles = [
    'vendor/jsQR.js',
    'shared/url-utils.js',
    'shared/qr-decoder.js',
    'background/service-worker.js',
    'content/result-overlay.js',
    'camera-permission/permission.js',
    'popup/popup.js',
    'tests/verify.mjs',
  ];

  for (const rel of jsFiles) {
    const full = path.join(ROOT, rel);
    execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
  }

  logPass(`syntax check (${jsFiles.length} JS files)`);
}

// ---------------------------------------------------------------------------
// 3. Test shared/url-utils.js
// ---------------------------------------------------------------------------
function verifyUrlUtils() {
  assert.equal(getSafeHttpUrl('https://example.com'), 'https://example.com/');
  assert.equal(getSafeHttpUrl('http://example.com/path?a=1#h'), 'http://example.com/path?a=1#h');
  assert.equal(getSafeHttpUrl('  https://openai.com/test  '), 'https://openai.com/test');

  // Unsafe schemes must be rejected
  assert.equal(getSafeHttpUrl('javascript:alert(1)'), null);
  assert.equal(getSafeHttpUrl('JAVASCRIPT:alert(1)'), null);
  assert.equal(getSafeHttpUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(getSafeHttpUrl('file:///C:/Windows/System32/calc.exe'), null);
  assert.equal(getSafeHttpUrl('ftp://example.com/file'), null);
  assert.equal(getSafeHttpUrl('vbscript:msgbox(1)'), null);

  // Non-URLs / malformed strings
  assert.equal(getSafeHttpUrl(''), null);
  assert.equal(getSafeHttpUrl('   '), null);
  assert.equal(getSafeHttpUrl('hello world'), null);
  assert.equal(getSafeHttpUrl('https://example.com extra'), null);
  assert.equal(getSafeHttpUrl('https://example.com\nhttps://evil.com'), null);
  assert.equal(getSafeHttpUrl(null), null);

  logPass('getSafeHttpUrl validation');
}

// ---------------------------------------------------------------------------
// 4. Minimal Version 1/2 QR Code generator (Byte mode, ECC L, Mask 0)
//    Used only to generate real RGBA test images for jsQR verification.
// ---------------------------------------------------------------------------
function generateQrMatrix(text) {
  const data = Buffer.from(text, 'utf8');
  // Version 1-L holds up to 17 bytes; Version 2-L holds up to 32 bytes.
  const spec = data.length <= 17
    ? { version: 1, size: 21, dataBytes: 19, ecBytes: 7, align: [] }
    : { version: 2, size: 25, dataBytes: 34, ecBytes: 10, align: [6, 18] };
  assert.ok(data.length <= spec.dataBytes - 2, `Text too long for test encoder: ${text}`);

  // GF(256) tables with primitive polynomial 0x11d
  const exp = new Uint8Array(512);
  const log = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    exp[i] = x;
    log[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];

  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : exp[log[a] + log[b]]);

  // Build generator polynomial for ecBytes
  let gen = [1];
  for (let i = 0; i < spec.ecBytes; i++) {
    const next = new Array(gen.length + 1).fill(0);
    for (let j = 0; j < gen.length; j++) {
      next[j] ^= gen[j];
      next[j + 1] ^= gfMul(gen[j], exp[i]);
    }
    gen = next;
  }

  // Encode byte mode payload into bits
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(data.length, 8);
  for (const byte of data) pushBits(byte, 8);
  const maxBits = spec.dataBytes * 8;
  pushBits(0, Math.min(4, maxBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    codewords.push(b);
  }
  const pads = [0xec, 0x11];
  let p = 0;
  while (codewords.length < spec.dataBytes) {
    codewords.push(pads[p % 2]);
    p++;
  }

  // Reed-Solomon remainder
  const ec = new Array(spec.ecBytes).fill(0);
  for (const byte of codewords) {
    const factor = byte ^ ec[0];
    ec.shift();
    ec.push(0);
    for (let i = 0; i < spec.ecBytes; i++) {
      ec[i] ^= gfMul(gen[i + 1], factor);
    }
  }
  const allCodewords = [...codewords, ...ec];
  const stream = [];
  for (const byte of allCodewords) {
    for (let i = 7; i >= 0; i--) stream.push((byte >> i) & 1);
  }

  const size = spec.size;
  const grid = Array.from({ length: size }, () => new Array(size).fill(null));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

  const setModule = (r, c, val, lock = true) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = val;
    if (lock) reserved[r][c] = true;
  };

  // Finder patterns + separators
  const drawFinder = (top, left) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const onBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        setModule(top + r, left + c, inOuter && (onBorder || inCenter) ? 1 : 0, true);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment pattern for version 2
  if (spec.align.length) {
    const ar = spec.align[1];
    const ac = spec.align[1];
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        const dist = Math.max(Math.abs(r), Math.abs(c));
        setModule(ar + r, ac + c, dist === 2 || dist === 0 ? 1 : 0, true);
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0 ? 1 : 0, true);
    setModule(i, 6, i % 2 === 0 ? 1 : 0, true);
  }

  // Dark module
  setModule(4 * spec.version + 9, 8, 1, true);

  // Reserve format info modules
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) setModule(8, i, 0, true);
    if (!reserved[i][8]) setModule(i, 8, 0, true);
  }
  for (let i = 0; i < 8; i++) {
    setModule(8, size - 1 - i, 0, true);
    if (i < 7) setModule(size - 1 - i, 8, 0, true);
  }

  // Place data bits with mask 0: (r + c) % 2 === 0
  let bitIdx = 0;
  let goingUp = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = goingUp ? size - 1 - step : step;
      for (let offset = 0; offset < 2; offset++) {
        const c = col - offset;
        if (reserved[r][c]) continue;
        const bit = bitIdx < stream.length ? stream[bitIdx++] : 0;
        const masked = (r + c) % 2 === 0 ? bit ^ 1 : bit;
        grid[r][c] = masked;
      }
    }
    goingUp = !goingUp;
  }

  // Format info for ECC L (01) + Mask 0 (000) -> 0b01000, BCH + XOR mask 0x5412 = 0x77c4
  const fmt = 0x77c4;
  const fmtBits = Array.from({ length: 15 }, (_, i) => (fmt >> (14 - i)) & 1);
  // Top-left copy
  const tlCoords = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  tlCoords.forEach(([r, c], i) => { grid[r][c] = fmtBits[i]; });
  // Other two copies
  for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = fmtBits[i];
  for (let i = 7; i < 15; i++) grid[8][size - 15 + i] = fmtBits[i];

  return grid;
}

function matrixToImageData(grid, { scale = 6, quiet = 4, inverted = false } = {}) {
  const n = grid.length;
  const dim = (n + quiet * 2) * scale;
  const data = new Uint8ClampedArray(dim * dim * 4);

  const fg = inverted ? 255 : 0;
  const bg = inverted ? 0 : 255;

  for (let y = 0; y < dim; y++) {
    const modR = Math.floor(y / scale) - quiet;
    for (let x = 0; x < dim; x++) {
      const modC = Math.floor(x / scale) - quiet;
      const isDark = modR >= 0 && modR < n && modC >= 0 && modC < n && grid[modR][modC] === 1;
      const v = isDark ? fg : bg;
      const idx = (y * dim + x) * 4;
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  return { data, width: dim, height: dim };
}

function verifyQrDecoding() {
  const urlPayload = 'https://example.com/qr';
  const urlMatrix = generateQrMatrix(urlPayload);
  assert.equal(decodeImageData(matrixToImageData(urlMatrix)), urlPayload);
  logPass('decode normal black-on-white URL QR');

  const textPayload = 'Hello QR!';
  const textMatrix = generateQrMatrix(textPayload);
  assert.equal(decodeImageData(matrixToImageData(textMatrix)), textPayload);
  logPass('decode plain-text QR');

  assert.equal(decodeImageData(matrixToImageData(urlMatrix, { inverted: true })), urlPayload);
  logPass('decode inverted white-on-black QR');

  // Blank white image returns null
  const blank = { data: new Uint8ClampedArray(200 * 200 * 4).fill(255), width: 200, height: 200 };
  assert.equal(decodeImageData(blank), null);

  // Deterministic pseudo-noise returns null
  const noiseData = new Uint8ClampedArray(128 * 128 * 4);
  let seed = 1337;
  for (let i = 0; i < noiseData.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const v = (seed >> 16) & 255;
    noiseData[i] = v;
    noiseData[i + 1] = v;
    noiseData[i + 2] = v;
    noiseData[i + 3] = 255;
  }
  assert.equal(decodeImageData({ data: noiseData, width: 128, height: 128 }), null);
  logPass('non-QR blank and noise images return null');
}

verifyManifest();
verifySyntax();
verifyUrlUtils();
verifyQrDecoding();
console.log('\nAll verification checks passed!');
