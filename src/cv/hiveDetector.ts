import { BEES, MUTATIONS, RARITY_RGB, SPRITE_TILE, type BeeDef } from '../data/bees';
import { createEmptyHive, HIVE_COLS, HIVE_MAX_ROWS, slotIndex, type HiveState } from '../core/hive';

export interface NormalizedPoint {
  x: number; // 0..1 relative to source image width
  y: number; // 0..1 relative to source image height
}

export interface ManualGridSpec {
  tl: NormalizedPoint; // top-left hex center (col 1, row = rows)
  tr: NormalizedPoint; // top-right hex center (col 5, row = rows)
  bl: NormalizedPoint; // bottom-left hex center (col 1, row = 1)
  br: NormalizedPoint; // bottom-right hex center (col 5, row = 1)
  rows: number; // 5..10
}

export interface DetectionResult {
  hive: HiveState;
  rows: number;
  gridFound: boolean;
  corners: ManualGridSpec;
  /** 3x3 homography mapping canonical hex (gx, gy) -> normalized image (0..1, 0..1) */
  normH: number[];
  detectedBees: number;
  lowConfidenceIndices: number[];
  elapsedMs: number;
  warning?: string;
}

// Calibrated real in-game Roblox rendered rarity background RGBs
const INGAME_RARITY_RGB: Record<BeeDef['rarity'], readonly [number, number, number]> = {
  Common: [205, 152, 42],
  Rare: [228, 230, 236],
  Epic: [253, 224, 14],
  Legendary: [82, 244, 238],
  Mythic: [196, 170, 252],
  Event: [160, 234, 108],
};

const SQRT3 = Math.sqrt(3);
const T_SZ = 40;
const R_T = 17.5;
const CX_T = (T_SZ - 1) / 2;

interface BeeTemplateVariant {
  rgbUnit: Float32Array;
  rgbRaw: Float32Array;
  fgUnit: Float32Array;
}

interface BeeTemplate {
  bee: BeeDef;
  tint: 'red' | 'blue' | 'dark';
  variants: BeeTemplateVariant[];
}

interface CachedTemplateBank {
  innerIndices: Int32Array;
  ringTopIndices: Int32Array;
  ringBotIndices: Int32Array;
  outerBotIndices: Int32Array;
  mutIndices: Int32Array;
  templates: BeeTemplate[];
}

let cachedBank: CachedTemplateBank | null = null;

/**
 * Explicitly discards all CV template buffers so memory returns to baseline
 * once the user confirms/closes the screenshot detector.
 */
export function disposeDetectorResources(): void {
  cachedBank = null;
}

export function canonicalXY(c: number, r: number): [number, number] {
  const u = c % 2 === 0 ? r * 2 + 1 : r * 2;
  return [(c - 1) * 1.5, -u * (SQRT3 / 2)];
}

export function applyHomography(H: readonly number[], x: number, y: number): [number, number] {
  const d = H[6] * x + H[7] * y + H[8];
  if (Math.abs(d) < 1e-9) return [0, 0];
  return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const mx = rn > gn ? (rn > bn ? rn : bn) : gn > bn ? gn : bn;
  const mn = rn < gn ? (rn < bn ? rn : bn) : gn < bn ? gn : bn;
  const df = mx - mn;
  let h = 0;
  if (df > 1e-5) {
    if (mx === rn) h = ((60 * ((gn - bn) / df)) % 360 + 360) % 360;
    else if (mx === gn) h = 60 * ((bn - rn) / df) + 120;
    else h = 60 * ((rn - gn) / df) + 240;
  }
  const s = mx > 1e-5 ? df / mx : 0;
  return [h, s, mx];
}

function hueDist(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

function computeRarityPenalties(bgR: number, bgG: number, bgB: number): Record<BeeDef['rarity'], number> {
  const [hue, sat, val] = rgbToHsv(bgR, bgG, bgB);
  return {
    Rare: Math.max(0, sat - 0.18) * 3.0 + Math.max(0, 0.62 - val) * 2.0,
    Epic: hueDist(hue, 53) / 30 + Math.max(0, 0.55 - sat) * 2.5 + Math.max(0, 0.78 - val) * 1.5,
    Common: hueDist(hue, 43) / 30 + Math.max(0, 0.45 - sat) * 2.0 + Math.max(0, val - 0.9) * 1.2,
    Event: hueDist(hue, 98) / 40 + Math.max(0, 0.28 - sat) * 2.5,
    Legendary: hueDist(hue, 180) / 35 + Math.max(0, 0.25 - sat) * 2.5,
    Mythic: hueDist(hue, 260) / 45 + Math.max(0, 0.12 - sat) * 2.5,
  };
}

function buildIndexMasks() {
  const inner: number[] = [];
  const ringTop: number[] = [];
  const ringBot: number[] = [];
  const outerBot: number[] = [];
  const mut: number[] = [];

  for (let y = 0; y < T_SZ; y++) {
    for (let x = 0; x < T_SZ; x++) {
      const idx = y * T_SZ + x;
      const dx = Math.abs(x - CX_T) / R_T;
      const dy = Math.abs(y - CX_T) / R_T;
      const inHex = (scale: number) => dy <= (SQRT3 / 2) * scale && dx + dy / SQRT3 <= scale;
      const inLevelZone = x < T_SZ * 0.36 && y > T_SZ * 0.45;

      if (inHex(0.68) && !inLevelZone) {
        inner.push(idx);
      }
      if (inHex(0.89) && !inHex(0.67) && !inLevelZone) {
        if (y < CX_T) ringTop.push(idx);
        else ringBot.push(idx);
      }
      if (inHex(1.04) && !inHex(0.84) && y >= CX_T && !inLevelZone) {
        outerBot.push(idx);
      }
      if (x >= T_SZ * 0.02 && x <= T_SZ * 0.40 && y >= T_SZ * 0.42 && y <= T_SZ * 0.84) {
        mut.push(idx);
      }
    }
  }

  return {
    innerIndices: Int32Array.from(inner),
    ringTopIndices: Int32Array.from(ringTop),
    ringBotIndices: Int32Array.from(ringBot),
    outerBotIndices: Int32Array.from(outerBot),
    mutIndices: Int32Array.from(mut),
  };
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

function resizeBilinearRgba(
  src: Uint8ClampedArray,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): Uint8ClampedArray {
  const dst = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const sy = ((y + 0.5) * sh) / dh - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(sh - 1, y0 + 1));
    const wy = sy - Math.floor(sy);
    for (let x = 0; x < dw; x++) {
      const sx = ((x + 0.5) * sw) / dw - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(sw - 1, x0 + 1));
      const wx = sx - Math.floor(sx);
      const p00 = (y0 * sw + x0) * 4;
      const p10 = (y0 * sw + x1) * 4;
      const p01 = (y1 * sw + x0) * 4;
      const p11 = (y1 * sw + x1) * 4;
      const o = (y * dw + x) * 4;
      for (let c = 0; c < 4; c++) {
        const top = src[p00 + c] * (1 - wx) + src[p10 + c] * wx;
        const bot = src[p01 + c] * (1 - wx) + src[p11 + c] * wx;
        dst[o + c] = Math.round(top * (1 - wy) + bot * wy);
      }
    }
  }
  return dst;
}

export function buildTemplateBankFromSpriteRgba(
  spriteRgba: Uint8ClampedArray,
  spriteW: number,
): CachedTemplateBank {
  const masks = buildIndexMasks();
  const nInner = masks.innerIndices.length;
  const tileRgba = new Uint8ClampedArray(SPRITE_TILE * SPRITE_TILE * 4);
  const templates: BeeTemplate[] = [];

  for (const bee of BEES) {
    const bg = INGAME_RARITY_RGB[bee.rarity] || RARITY_RGB[bee.rarity];
    const x0 = bee.spriteCol * SPRITE_TILE;
    const y0 = bee.spriteRow * SPRITE_TILE;
    for (let ty = 0; ty < SPRITE_TILE; ty++) {
      const srcOff = ((y0 + ty) * spriteW + x0) * 4;
      tileRgba.set(spriteRgba.subarray(srcOff, srcOff + SPRITE_TILE * 4), ty * SPRITE_TILE * 4);
    }

    const variants: BeeTemplateVariant[] = [];
    for (const fScale of [1.26, 1.44]) {
      const fSz = Math.round(R_T * fScale);
      const faceRes = resizeBilinearRgba(tileRgba, SPRITE_TILE, SPRITE_TILE, fSz, fSz);
      const off = Math.floor((T_SZ - fSz) / 2);

      // Composite onto T_SZ x T_SZ background
      const comp = new Float32Array(T_SZ * T_SZ * 3);
      for (let i = 0; i < T_SZ * T_SZ; i++) {
        comp[i * 3] = bg[0];
        comp[i * 3 + 1] = bg[1];
        comp[i * 3 + 2] = bg[2];
      }
      for (let fy = 0; fy < fSz; fy++) {
        const dy = off + fy;
        if (dy < 0 || dy >= T_SZ) continue;
        for (let fx = 0; fx < fSz; fx++) {
          const dx = off + fx;
          if (dx < 0 || dx >= T_SZ) continue;
          const p4 = (fy * fSz + fx) * 4;
          const a = faceRes[p4 + 3] / 255;
          const o3 = (dy * T_SZ + dx) * 3;
          comp[o3] = faceRes[p4] * a + comp[o3] * (1 - a);
          comp[o3 + 1] = faceRes[p4 + 1] * a + comp[o3 + 1] * (1 - a);
          comp[o3 + 2] = faceRes[p4 + 2] * a + comp[o3 + 2] * (1 - a);
        }
      }

      const rgbRaw = new Float32Array(nInner * 3);
      const fgRaw = new Float32Array(nInner);
      let sumRgb = 0;
      let sumFg = 0;

      for (let i = 0; i < nInner; i++) {
        const o3 = masks.innerIndices[i] * 3;
        const r = comp[o3];
        const g = comp[o3 + 1];
        const b = comp[o3 + 2];
        rgbRaw[i * 3] = r;
        rgbRaw[i * 3 + 1] = g;
        rgbRaw[i * 3 + 2] = b;
        sumRgb += r + g + b;
        const fd = Math.hypot(r - bg[0], g - bg[1], b - bg[2]);
        fgRaw[i] = fd;
        sumFg += fd;
      }

      const meanRgb = sumRgb / (nInner * 3);
      const rgbUnit = new Float32Array(nInner * 3);
      let normRgbSq = 0;
      for (let i = 0; i < nInner * 3; i++) {
        const v = rgbRaw[i] - meanRgb;
        rgbUnit[i] = v;
        normRgbSq += v * v;
      }
      const invNormRgb = 1 / (Math.sqrt(normRgbSq) + 1e-6);
      for (let i = 0; i < nInner * 3; i++) rgbUnit[i] *= invNormRgb;

      const meanFg = sumFg / nInner;
      const fgUnit = new Float32Array(nInner);
      let normFgSq = 0;
      for (let i = 0; i < nInner; i++) {
        const v = fgRaw[i] - meanFg;
        fgUnit[i] = v;
        normFgSq += v * v;
      }
      const invNormFg = 1 / (Math.sqrt(normFgSq) + 1e-6);
      for (let i = 0; i < nInner; i++) fgUnit[i] *= invNormFg;

      variants.push({ rgbUnit, rgbRaw, fgUnit });
    }

    const fc = bee.fc;
    const tint: 'red' | 'blue' | 'dark' =
      fc[0] > 180 && fc[1] < 120 ? 'red' : fc[2] > 170 && fc[0] < 120 ? 'blue' : 'dark';
    templates.push({ bee, tint, variants });
  }

  return { ...masks, templates };
}

async function ensureTemplateBank(spriteUrl = '/bee-faces.webp'): Promise<CachedTemplateBank> {
  if (cachedBank) return cachedBank;
  const spriteImg = await loadImage(spriteUrl);
  const canvas = document.createElement('canvas');
  canvas.width = spriteImg.naturalWidth;
  canvas.height = spriteImg.naturalHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not create 2D canvas context');
  ctx.drawImage(spriteImg, 0, 0);
  const spriteRgba = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const sw = canvas.width;
  canvas.width = 0;
  canvas.height = 0;

  cachedBank = buildTemplateBankFromSpriteRgba(spriteRgba, sw);
  return cachedBank;
}

/**
 * Solves A * x = b for an 8x8 linear system using Gaussian elimination with partial pivoting.
 */
function solve8x8(A: Float64Array, b: Float64Array): Float64Array | null {
  const n = 8;
  const M = new Float64Array(n * (n + 1));
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) M[r * (n + 1) + c] = A[r * n + c];
    M[r * (n + 1) + n] = b[r];
  }

  for (let col = 0; col < n; col++) {
    let piv = col;
    let maxAbs = Math.abs(M[col * (n + 1) + col]);
    for (let r = col + 1; r < n; r++) {
      const a = Math.abs(M[r * (n + 1) + col]);
      if (a > maxAbs) {
        maxAbs = a;
        piv = r;
      }
    }
    if (maxAbs < 1e-12) return null;
    if (piv !== col) {
      for (let c = col; c <= n; c++) {
        const tmp = M[col * (n + 1) + c];
        M[col * (n + 1) + c] = M[piv * (n + 1) + c];
        M[piv * (n + 1) + c] = tmp;
      }
    }
    const diag = M[col * (n + 1) + col];
    for (let c = col; c <= n; c++) M[col * (n + 1) + c] /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r * (n + 1) + col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) {
        M[r * (n + 1) + c] -= f * M[col * (n + 1) + c];
      }
    }
  }

  const out = new Float64Array(n);
  for (let r = 0; r < n; r++) out[r] = M[r * (n + 1) + n];
  return out;
}

/**
 * Least-squares 8-DOF homography fit via normal equations (A^T A) h = A^T b.
 */
export function fitHomography(src: readonly [number, number][], dst: readonly [number, number][]): number[] | null {
  const n = src.length;
  if (n < 4) return null;
  const AtA = new Float64Array(64);
  const Atb = new Float64Array(8);
  const row = new Float64Array(8);

  const addEq = (rhs: number) => {
    for (let r = 0; r < 8; r++) {
      const rv = row[r];
      if (rv === 0) continue;
      Atb[r] += rv * rhs;
      const off = r * 8;
      for (let c = 0; c < 8; c++) AtA[off + c] += rv * row[c];
    }
  };

  for (let i = 0; i < n; i++) {
    const [x, y] = src[i];
    const [u, v] = dst[i];
    row[0] = x; row[1] = y; row[2] = 1; row[3] = 0; row[4] = 0; row[5] = 0; row[6] = -u * x; row[7] = -u * y;
    addEq(u);
    row[0] = 0; row[1] = 0; row[2] = 0; row[3] = x; row[4] = y; row[5] = 1; row[6] = -v * x; row[7] = -v * y;
    addEq(v);
  }

  const h = solve8x8(AtA, Atb);
  if (!h) return null;
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1.0];
}

function dilateBinary(src: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  // Separable 1D horizontal + vertical box dilation: O(w * h), super fast!
  const tmp = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const off = y * w;
    let run = 0;
    for (let x = 0; x < Math.min(w, radius); x++) run += src[off + x];
    for (let x = 0; x < w; x++) {
      if (x + radius < w) run += src[off + x + radius];
      if (x - radius - 1 >= 0) run -= src[off + x - radius - 1];
      tmp[off + x] = run > 0 ? 1 : 0;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) {
    let run = 0;
    for (let y = 0; y < Math.min(h, radius); y++) run += tmp[y * w + x];
    for (let y = 0; y < h; y++) {
      if (y + radius < h) run += tmp[(y + radius) * w + x];
      if (y - radius - 1 >= 0) run -= tmp[(y - radius - 1) * w + x];
      out[y * w + x] = run > 0 ? 1 : 0;
    }
  }
  return out;
}

function largestComponentMask(bin: Uint8Array, w: number, h: number): Uint8Array {
  const vis = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let bestPixels: number[] = [];

  for (let i = 0; i < w * h; i++) {
    if (!bin[i] || vis[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    vis[i] = 1;
    const comp: number[] = [];

    while (head < tail) {
      const cur = queue[head++];
      comp.push(cur);
      const x = cur % w;
      const y = (cur - x) / w;
      if (x > 0 && bin[cur - 1] && !vis[cur - 1]) { vis[cur - 1] = 1; queue[tail++] = cur - 1; }
      if (x + 1 < w && bin[cur + 1] && !vis[cur + 1]) { vis[cur + 1] = 1; queue[tail++] = cur + 1; }
      if (y > 0 && bin[cur - w] && !vis[cur - w]) { vis[cur - w] = 1; queue[tail++] = cur - w; }
      if (y + 1 < h && bin[cur + w] && !vis[cur + w]) { vis[cur + w] = 1; queue[tail++] = cur + w; }
    }
    if (comp.length > bestPixels.length) bestPixels = comp;
  }

  const out = new Uint8Array(w * h);
  for (let i = 0; i < bestPixels.length; i++) out[bestPixels[i]] = 1;
  return out;
}

function floodFillExterior(solid: Uint8Array, w: number, h: number): Uint8Array {
  const outside = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const push = (idx: number) => {
    if (!solid[idx] && !outside[idx]) {
      outside[idx] = 1;
      queue[tail++] = idx;
    }
  };
  for (let x = 0; x < w; x++) {
    push(x);
    push((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    push(y * w);
    push(y * w + (w - 1));
  }

  while (head < tail) {
    const cur = queue[head++];
    const x = cur % w;
    const y = (cur - x) / w;
    if (x > 0) push(cur - 1);
    if (x + 1 < w) push(cur + 1);
    if (y > 0) push(cur - w);
    if (y + 1 < h) push(cur + w);
  }

  // Return filled interior (~outside)
  const filled = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) filled[i] = outside[i] ? 0 : 1;
  return filled;
}

function chamferDistToWall(wall: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e6;
  const d = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) d[i] = wall[i] ? 0 : INF;

  for (let y = 0; y < h; y++) {
    const off = y * w;
    for (let x = 0; x < w; x++) {
      let v = d[off + x];
      if (v === 0) continue;
      if (x > 0 && d[off + x - 1] + 1 < v) v = d[off + x - 1] + 1;
      if (y > 0) {
        const up = off - w;
        if (d[up + x] + 1 < v) v = d[up + x] + 1;
        if (x > 0 && d[up + x - 1] + 1.414 < v) v = d[up + x - 1] + 1.414;
        if (x + 1 < w && d[up + x + 1] + 1.414 < v) v = d[up + x + 1] + 1.414;
      }
      d[off + x] = v;
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    const off = y * w;
    for (let x = w - 1; x >= 0; x--) {
      let v = d[off + x];
      if (v === 0) continue;
      if (x + 1 < w && d[off + x + 1] + 1 < v) v = d[off + x + 1] + 1;
      if (y + 1 < h) {
        const dn = off + w;
        if (d[dn + x] + 1 < v) v = d[dn + x] + 1;
        if (x > 0 && d[dn + x - 1] + 1.414 < v) v = d[dn + x - 1] + 1.414;
        if (x + 1 < w && d[dn + x + 1] + 1.414 < v) v = d[dn + x + 1] + 1.414;
      }
      d[off + x] = v;
    }
  }
  return d;
}

function hasRealSlotBevel(
  bevelD: Uint8Array,
  H: readonly number[],
  w: number,
  h: number,
  c: number,
  r: number,
): boolean {
  const [gx, gy] = canonicalXY(c, r);
  let topHits = 0;
  let botHits = 0;
  for (let k = 0; k < 12; k++) {
    const ang = (k * Math.PI * 2) / 12;
    const [bx, by] = applyHomography(H, gx + 0.92 * Math.cos(ang), gy + 0.92 * Math.sin(ang));
    const ix = Math.round(bx);
    const iy = Math.round(by);
    if (ix >= 0 && ix < w && iy >= 0 && iy < h && bevelD[iy * w + ix]) {
      if (Math.sin(ang) < 0) topHits++;
      else botHits++;
    }
  }
  return topHits >= 2 && botHits >= 2 && topHits + botHits >= 7;
}

function bestModeVector(cands: readonly [number, number, number][]): [number, number] | null {
  if (cands.length === 0) return null;
  let bestCount = -1;
  let bestIndices: number[] = [];
  for (let k = 0; k < cands.length; k++) {
    const tol = Math.max(5, cands[k][2] * 0.14);
    const inl: number[] = [];
    for (let m = 0; m < cands.length; m++) {
      if (Math.hypot(cands[m][0] - cands[k][0], cands[m][1] - cands[k][1]) < tol) {
        inl.push(m);
      }
    }
    if (inl.length > bestCount) {
      bestCount = inl.length;
      bestIndices = inl;
    }
  }
  const xs = bestIndices.map((i) => cands[i][0]).sort((a, b) => a - b);
  const ys = bestIndices.map((i) => cands[i][1]).sort((a, b) => a - b);
  const mid = Math.floor(xs.length / 2);
  return [xs[mid], ys[mid]];
}

function medianOfSorted(arr: number[]): number {
  if (arr.length === 0) return 0;
  return arr[Math.floor(arr.length / 2)];
}

function samplePatchRGB(
  rgbaFull: Uint8ClampedArray,
  wFull: number,
  hFull: number,
  normH: readonly number[],
  c: number,
  r: number,
  outBuf: Float32Array,
): void {
  const [gx0, gy0] = canonicalXY(c, r);
  for (let y = 0; y < T_SZ; y++) {
    const ly = (y - CX_T) / R_T + gy0;
    for (let x = 0; x < T_SZ; x++) {
      const lx = (x - CX_T) / R_T + gx0;
      const [nx, ny] = applyHomography(normH, lx, ly);
      const ix = Math.max(0, Math.min(wFull - 1, Math.round(nx * wFull)));
      const iy = Math.max(0, Math.min(hFull - 1, Math.round(ny * hFull)));
      const p4 = (iy * wFull + ix) * 4;
      const o3 = (y * T_SZ + x) * 3;
      outBuf[o3] = rgbaFull[p4];
      outBuf[o3 + 1] = rgbaFull[p4 + 1];
      outBuf[o3 + 2] = rgbaFull[p4 + 2];
    }
  }
}

interface SlotClassification {
  beeId: number; // 0 = empty
  gifted: boolean;
  mutationId: number;
  confidence: number;
}

function classifyPatch(patch: Float32Array, bank: CachedTemplateBank): SlotClassification {
  const inner = bank.innerIndices;
  const nInner = inner.length;

  // 1. Check for empty olive-brown hive slot
  const grays: number[] = new Array(nInner);
  const hues: number[] = new Array(nInner);
  const sats: number[] = new Array(nInner);
  let sumG = 0;
  let sumV = 0;

  for (let i = 0; i < nInner; i++) {
    const o3 = inner[i] * 3;
    const r = patch[o3];
    const g = patch[o3 + 1];
    const b = patch[o3 + 2];
    const gray = 0.299 * r + 0.587 * g + 0.114 * b;
    grays[i] = gray;
    sumG += gray;
    const [h, s, v] = rgbToHsv(r, g, b);
    hues[i] = h;
    sats[i] = s;
    sumV += v;
  }

  const meanG = sumG / nInner;
  let varG = 0;
  for (let i = 0; i < nInner; i++) {
    const d = grays[i] - meanG;
    varG += d * d;
  }
  const stdG = Math.sqrt(varG / nInner);
  const meanV = sumV / nInner;
  const sortedH = [...hues].sort((a, b) => a - b);
  const sortedS = [...sats].sort((a, b) => a - b);
  const medH = medianOfSorted(sortedH);
  const medS = medianOfSorted(sortedS);

  // 1. Check for empty hive slot (olive-brown on yellow hives OR uniform dark empty slot on dark/blue hives)
  if (
    (stdG < 22 && meanV < 0.72 && medH >= 28 && medH <= 56 && medS >= 0.42) ||
    (stdG < 14 && meanV < 0.34)
  ) {
    return { beeId: 0, gifted: false, mutationId: 0, confidence: 0.96 };
  }

  // 2. Estimate background rarity color (median of top 50% brightest inner pixels)
  const sortedG = [...grays].sort((a, b) => a - b);
  const brightThresh = sortedG[Math.floor(nInner * 0.5)];
  const bgRs: number[] = [];
  const bgGs: number[] = [];
  const bgBs: number[] = [];
  for (let i = 0; i < nInner; i++) {
    if (grays[i] >= brightThresh) {
      const o3 = inner[i] * 3;
      bgRs.push(patch[o3]);
      bgGs.push(patch[o3 + 1]);
      bgBs.push(patch[o3 + 2]);
    }
  }
  bgRs.sort((a, b) => a - b);
  bgGs.sort((a, b) => a - b);
  bgBs.sort((a, b) => a - b);
  const bgR = medianOfSorted(bgRs);
  const bgG = medianOfSorted(bgGs);
  const bgB = medianOfSorted(bgBs);
  const rarityPen = computeRarityPenalties(bgR, bgG, bgB);

  // 3. Detect foreground face color tint (red vs blue vs dark)
  let fgCount = 0;
  let redCnt = 0;
  let blueCnt = 0;
  let darkCnt = 0;
  for (let i = 0; i < nInner; i++) {
    const o3 = inner[i] * 3;
    const r = patch[o3];
    const g = patch[o3 + 1];
    const b = patch[o3 + 2];
    const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
    if (dist > 55) {
      fgCount++;
      if (r > 155 && r - g > 75 && r - b > 90) redCnt++;
      if (b > 140 && r - b < -55) blueCnt++;
      if (r < 95 && g < 95 && b < 95) darkCnt++;
    }
  }
  let obsTint: 'red' | 'blue' | 'dark' | 'unknown' = 'unknown';
  if (fgCount >= 10) {
    const redF = redCnt / fgCount;
    const blueF = blueCnt / fgCount;
    const darkF = darkCnt / fgCount;
    if (redF > 0.25 && redF > blueF * 1.4) obsTint = 'red';
    else if (blueF > 0.25 && blueF > redF * 1.4) obsTint = 'blue';
    else if (darkF > 0.22) obsTint = 'dark';
  }

  // 4. Build 9 shifted inner vectors (dx, dy in {-2, 0, +2}) to handle 3D parallax
  const shifts: { rgbUnit: Float32Array; rgbRaw: Float32Array; fgUnit: Float32Array }[] = [];
  for (const dy of [-2, 0, 2]) {
    for (const dx of [-2, 0, 2]) {
      const rgbRaw = new Float32Array(nInner * 3);
      const fgRaw = new Float32Array(nInner);
      let sRgb = 0;
      let sFg = 0;
      for (let i = 0; i < nInner; i++) {
        const idx = inner[i];
        const x = idx % T_SZ;
        const y = (idx - x) / T_SZ;
        const sx = (x - dx + T_SZ) % T_SZ;
        const sy = (y - dy + T_SZ) % T_SZ;
        const o3 = (sy * T_SZ + sx) * 3;
        const r = patch[o3];
        const g = patch[o3 + 1];
        const b = patch[o3 + 2];
        rgbRaw[i * 3] = r;
        rgbRaw[i * 3 + 1] = g;
        rgbRaw[i * 3 + 2] = b;
        sRgb += r + g + b;
        const fd = Math.hypot(r - bgR, g - bgG, b - bgB);
        fgRaw[i] = fd;
        sFg += fd;
      }
      const mRgb = sRgb / (nInner * 3);
      const rgbUnit = new Float32Array(nInner * 3);
      let nRgbSq = 0;
      for (let i = 0; i < nInner * 3; i++) {
        const v = rgbRaw[i] - mRgb;
        rgbUnit[i] = v;
        nRgbSq += v * v;
      }
      const invR = 1 / (Math.sqrt(nRgbSq) + 1e-6);
      for (let i = 0; i < nInner * 3; i++) rgbUnit[i] *= invR;

      const mFg = sFg / nInner;
      const fgUnit = new Float32Array(nInner);
      let nFgSq = 0;
      for (let i = 0; i < nInner; i++) {
        const v = fgRaw[i] - mFg;
        fgUnit[i] = v;
        nFgSq += v * v;
      }
      const invF = 1 / (Math.sqrt(nFgSq) + 1e-6);
      for (let i = 0; i < nInner; i++) fgUnit[i] *= invF;

      shifts.push({ rgbUnit, rgbRaw, fgUnit });
    }
  }

  // 5. Score all 46 bee templates
  let bestScore = -1e9;
  let secondScore = -1e9;
  let bestBee: BeeDef = BEES[0];

  for (let ti = 0; ti < bank.templates.length; ti++) {
    const t = bank.templates[ti];
    const rPen = rarityPen[t.bee.rarity];
    let tPen = 0;
    if (obsTint !== 'unknown' && t.tint !== obsTint) {
      tPen = (obsTint === 'red' || obsTint === 'blue') && (t.tint === 'red' || t.tint === 'blue') ? 0.35 : 0.22;
    }

    let bestMatch = -9;
    for (let vi = 0; vi < t.variants.length; vi++) {
      const v = t.variants[vi];
      for (let si = 0; si < shifts.length; si++) {
        const sh = shifts[si];
        let dotRgb = 0;
        let l1 = 0;
        const len3 = nInner * 3;
        for (let k = 0; k < len3; k++) {
          dotRgb += sh.rgbUnit[k] * v.rgbUnit[k];
          l1 += Math.abs(sh.rgbRaw[k] - v.rgbRaw[k]);
        }
        let dotFg = 0;
        for (let k = 0; k < nInner; k++) {
          dotFg += sh.fgUnit[k] * v.fgUnit[k];
        }
        const m = dotRgb * 0.45 + dotFg * 0.55 + (1 - l1 / (len3 * 255)) * 0.45;
        if (m > bestMatch) bestMatch = m;
      }
    }

    const total = bestMatch - rPen * 0.48 - tPen;
    if (total > bestScore) {
      secondScore = bestScore;
      bestScore = total;
      bestBee = t.bee;
    } else if (total > secondScore) {
      secondScore = total;
    }
  }

  const margin = Math.max(0, bestScore - secondScore);
  const confidence = Math.min(0.99, Math.max(0.12, 0.44 + margin * 4.0));

  // 6. Gifted glow detection (requires BOTH top & bottom bright lemon-yellow ring!)
  const ringGlowFrac = (indices: Int32Array, rMin: number, gMin: number, bMax: number) => {
    let hits = 0;
    for (let i = 0; i < indices.length; i++) {
      const o3 = indices[i] * 3;
      if (patch[o3] > rMin && patch[o3 + 1] > gMin && patch[o3 + 2] < bMax) hits++;
    }
    return hits / Math.max(1, indices.length);
  };
  let gifted = false;
  if (bestBee.rarity === 'Epic') {
    gifted = ringGlowFrac(bank.outerBotIndices, 238, 202, 95) > 0.36;
  } else {
    const tg = ringGlowFrac(bank.ringTopIndices, 235, 205, 105);
    const bg = ringGlowFrac(bank.ringBotIndices, 235, 205, 105);
    gifted = tg > 0.28 && bg > 0.26;
  }

  // 7. Mutation detection from level digit color (lower-left corner)
  let whitePx = 0;
  for (let i = 0; i < bank.mutIndices.length; i++) {
    const o3 = bank.mutIndices[i] * 3;
    const [, s, v] = rgbToHsv(patch[o3], patch[o3 + 1], patch[o3 + 2]);
    if (v > 0.80 && s < 0.16) whitePx++;
  }
  let mutationId = 0;
  if (whitePx < 6) {
    let bestMut = 0;
    let bestCnt = 0;
    for (const mut of MUTATIONS) {
      // Skip yellow/gold/brown mutations that collide heavily with hive bevel; users can still edit manually
      if (mut.id === 3 || mut.id === 5 || mut.id === 7) continue;
      let cnt = 0;
      for (let i = 0; i < bank.mutIndices.length; i++) {
        const o3 = bank.mutIndices[i] * 3;
        const dist = Math.hypot(patch[o3] - mut.rgb[0], patch[o3 + 1] - mut.rgb[1], patch[o3 + 2] - mut.rgb[2]);
        if (dist < 62) cnt++;
      }
      if (cnt > bestCnt && cnt >= 7) {
        bestCnt = cnt;
        bestMut = mut.id;
      }
    }
    mutationId = bestMut;
  }

  return { beeId: bestBee.id, gifted, mutationId, confidence };
}

function autoFindHiveGrid(
  rgbaWork: Uint8ClampedArray,
  w: number,
  h: number,
): { H: number[]; rows: number; bevelD: Uint8Array } | null {
  const bevel = new Uint8Array(w * h);
  const bevelWithEmpty = new Uint8Array(w * h);

  for (let i = 0; i < w * h; i++) {
    const p4 = i * 4;
    const [hv, sv, vv] = rgbToHsv(rgbaWork[p4], rgbaWork[p4 + 1], rgbaWork[p4 + 2]);
    if (hv >= 31 && hv <= 46.8 && sv >= 0.86 && vv >= 0.25) {
      bevel[i] = 1;
      bevelWithEmpty[i] = 1;
    } else if (hv >= 34 && hv <= 50 && sv >= 0.58 && vv >= 0.25 && vv <= 0.62) {
      bevelWithEmpty[i] = 1;
    }
  }

  // Downsample 2x for fast main-hive segmentation + distance transform
  const w2 = Math.floor(w / 2);
  const h2 = Math.floor(h / 2);
  const bevel2 = new Uint8Array(w2 * h2);
  for (let y = 0; y < h2; y++) {
    for (let x = 0; x < w2; x++) {
      bevel2[y * w2 + x] = bevel[y * 2 * w + x * 2];
    }
  }

  const hiveBlob = dilateBinary(bevel2, w2, h2, 5);
  const mainHive2 = largestComponentMask(hiveBlob, w2, h2);
  const mainFilled2 = floodFillExterior(mainHive2, w2, h2);

  const wall2 = new Uint8Array(w2 * h2);
  for (let i = 0; i < w2 * h2; i++) wall2[i] = bevel2[i] || !mainFilled2[i] ? 1 : 0;

  const dist2 = chamferDistToWall(wall2, w2, h2);
  const dSmooth = new Float32Array(w2 * h2);
  const posVals: number[] = [];

  for (let y = 1; y < h2 - 1; y++) {
    for (let x = 1; x < w2 - 1; x++) {
      const s =
        (dist2[(y - 1) * w2 + (x - 1)] +
          dist2[(y - 1) * w2 + x] +
          dist2[(y - 1) * w2 + (x + 1)] +
          dist2[y * w2 + (x - 1)] +
          dist2[y * w2 + x] +
          dist2[y * w2 + (x + 1)] +
          dist2[(y + 1) * w2 + (x - 1)] +
          dist2[(y + 1) * w2 + x] +
          dist2[(y + 1) * w2 + (x + 1)]) /
        9;
      dSmooth[y * w2 + x] = s;
      if (s > 2.5) posVals.push(s);
    }
  }
  if (posVals.length < 20) return null;
  posVals.sort((a, b) => a - b);
  const estR2 = posVals[Math.min(posVals.length - 1, Math.floor(posVals.length * 0.98))];
  const minPeakD = Math.max(4, estR2 * 0.52);
  const suppRad = Math.max(6, Math.round(estR2 * 1.35));

  // Strict 3x3 local maxima
  const rawPeaks: { x: number; y: number; v: number }[] = [];
  for (let y = 2; y < h2 - 2; y++) {
    for (let x = 2; x < w2 - 2; x++) {
      const v = dSmooth[y * w2 + x];
      if (v < minPeakD) continue;
      if (
        v >= dSmooth[(y - 1) * w2 + (x - 1)] &&
        v >= dSmooth[(y - 1) * w2 + x] &&
        v >= dSmooth[(y - 1) * w2 + (x + 1)] &&
        v >= dSmooth[y * w2 + (x - 1)] &&
        v >= dSmooth[y * w2 + (x + 1)] &&
        v >= dSmooth[(y + 1) * w2 + (x - 1)] &&
        v >= dSmooth[(y + 1) * w2 + x] &&
        v >= dSmooth[(y + 1) * w2 + (x + 1)]
      ) {
        rawPeaks.push({ x: x * 2, y: y * 2, v: v * 2 });
      }
    }
  }
  rawPeaks.sort((a, b) => b.v - a.v);

  const peaks: [number, number][] = [];
  const suppSq = (suppRad * 2) * (suppRad * 2);
  for (const pk of rawPeaks) {
    let ok = true;
    for (const [ox, oy] of peaks) {
      if ((pk.x - ox) * (pk.x - ox) + (pk.y - oy) * (pk.y - oy) < suppSq) {
        ok = false;
        break;
      }
    }
    if (ok) peaks.push([pk.x, pk.y]);
  }
  if (peaks.length < 4) return null;

  // Estimate hex lattice basis vectors (vertical vRow, right-up vRU, right-down vRD)
  const estPitch = estR2 * 2 * 2.15;
  const vertCands: [number, number, number][] = [];
  const ruCands: [number, number, number][] = [];
  const rdCands: [number, number, number][] = [];

  for (let i = 0; i < peaks.length; i++) {
    for (let j = 0; j < peaks.length; j++) {
      if (i === j) continue;
      const dx = peaks[j][0] - peaks[i][0];
      const dy = peaks[j][1] - peaks[i][1];
      const dd = Math.hypot(dx, dy);
      if (dd < estPitch * 0.55 || dd > estPitch * 1.75) continue;
      const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (ang > -112 && ang < -68) vertCands.push([dx, dy, dd]);
      else if (ang > -58 && ang < -6) ruCands.push([dx, dy, dd]);
      else if (ang > 6 && ang < 58) rdCands.push([dx, dy, dd]);
    }
  }

  const vRow = bestModeVector(vertCands);
  if (!vRow) return null;
  const vRU = bestModeVector(ruCands);
  const vRD = bestModeVector(rdCands);

  let vCol: [number, number];
  if (vRU && vRD) {
    vCol = [0.5 * (vRU[0] + vRD[0]), 0.5 * (vRU[1] + vRD[1])];
  } else if (vRU) {
    vCol = [vRU[0] - 0.5 * vRow[0], vRU[1] - 0.5 * vRow[1]];
  } else if (vRD) {
    vCol = [vRD[0] + 0.5 * vRow[0], vRD[1] + 0.5 * vRow[1]];
  } else {
    vCol = [-vRow[1] * 0.866, vRow[0] * 0.866];
  }

  const tolStep = Math.hypot(vRow[0], vRow[1]) * 0.34;
  const steps: [number, number, number, number][] = [
    [0, 2, vRow[0], vRow[1]],
    [0, -2, -vRow[0], -vRow[1]],
    [1, 1, vCol[0] + 0.5 * vRow[0], vCol[1] + 0.5 * vRow[1]],
    [1, -1, vCol[0] - 0.5 * vRow[0], vCol[1] - 0.5 * vRow[1]],
    [-1, 1, -vCol[0] + 0.5 * vRow[0], -vCol[1] + 0.5 * vRow[1]],
    [-1, -1, -vCol[0] - 0.5 * vRow[0], -vCol[1] - 0.5 * vRow[1]],
  ];

  // Highest-degree seed peak
  let seedIdx = 0;
  let bestDeg = -1;
  for (let i = 0; i < peaks.length; i++) {
    let deg = 0;
    for (const [, , vx, vy] of steps) {
      const tx = peaks[i][0] + vx;
      const ty = peaks[i][1] + vy;
      let mn = 1e9;
      for (let j = 0; j < peaks.length; j++) {
        const d = Math.hypot(peaks[j][0] - tx, peaks[j][1] - ty);
        if (d < mn) mn = d;
      }
      if (mn < tolStep) deg++;
    }
    if (deg > bestDeg) {
      bestDeg = deg;
      seedIdx = i;
    }
  }

  // BFS hex-lattice propagation
  const assigned = new Map<number, [number, number]>();
  const usedCell = new Set<string>();
  assigned.set(seedIdx, [0, 0]);
  usedCell.add('0,0');
  const q: number[] = [seedIdx];

  while (q.length > 0) {
    const cur = q.shift()!;
    const [cc, cu] = assigned.get(cur)!;
    for (const [dc, du, vx, vy] of steps) {
      const nc = cc + dc;
      const nu = cu + du;
      const cKey = `${nc},${nu}`;
      if (usedCell.has(cKey)) continue;
      const tx = peaks[cur][0] + vx;
      const ty = peaks[cur][1] + vy;
      let bestJ = -1;
      let bestD = tolStep;
      for (let j = 0; j < peaks.length; j++) {
        if (assigned.has(j)) continue;
        const d = Math.hypot(peaks[j][0] - tx, peaks[j][1] - ty);
        if (d < bestD) {
          bestD = d;
          bestJ = j;
        }
      }
      if (bestJ >= 0) {
        assigned.set(bestJ, [nc, nu]);
        usedCell.add(cKey);
        q.push(bestJ);
      }
    }
  }

  const allCells = Array.from(assigned.values());
  let minDc = 1e9;
  let maxDc = -1e9;
  for (const [dc] of allCells) {
    if (dc < minDc) minDc = dc;
    if (dc > maxDc) maxDc = dc;
  }

  const bevelD = dilateBinary(bevelWithEmpty, w, h, 2);

  // Align 5-column BSS window & bottom row with exact odd-lower / even-higher parity
  let bestAlign: { cStart: number; shiftU: number; H: number[]; maxR: number } | null = null;
  let bestAlignScore = -1e9;

  for (let cStart = minDc - 2; cStart <= maxDc; cStart++) {
    const inWin: [number, number][] = [];
    for (const [dc, du] of allCells) {
      if (dc >= cStart && dc <= cStart + 4) inWin.push([dc - cStart + 1, du]);
    }
    if (inWin.length < 4) continue;

    let minOdd = 1e9;
    let maxOdd = -1e9;
    let minEven = 1e9;
    let maxEven = -1e9;
    for (const [c, du] of inWin) {
      if (c % 2 === 1) {
        if (du < minOdd) minOdd = du;
        if (du > maxOdd) maxOdd = du;
      } else {
        if (du < minEven) minEven = du;
        if (du > maxEven) maxEven = du;
      }
    }
    if (minOdd > 1e8 || minEven > 1e8) continue;

    const candShifts = new Set<number>([2 - minOdd]);
    if (minEven < minOdd) candShifts.add(3 - minEven);

    for (const su of candShifts) {
      let minRow = 1e9;
      let maxRow = -1e9;
      for (const [c, du] of inWin) {
        const rr = (du + su - (c % 2 === 0 ? 1 : 0)) / 2;
        if (rr < minRow) minRow = rr;
        if (rr > maxRow) maxRow = rr;
      }
      if (minRow < 1 || maxRow > HIVE_MAX_ROWS) continue;

      const srcPts: [number, number][] = [];
      const dstPts: [number, number][] = [];
      for (const [idx, [dc, du]] of assigned.entries()) {
        const cc = dc - cStart + 1;
        if (cc < 1 || cc > HIVE_COLS) continue;
        const rr = (du + su - (cc % 2 === 0 ? 1 : 0)) / 2;
        if (!Number.isInteger(rr) || rr < 1 || rr > HIVE_MAX_ROWS) continue;
        srcPts.push(canonicalXY(cc, rr));
        dstPts.push(peaks[idx]);
      }
      const Ht = fitHomography(srcPts, dstPts);
      if (!Ht) continue;

      let bevCells = 0;
      const checkRows = Math.max(5, Math.round(maxRow));
      for (let cc = 1; cc <= HIVE_COLS; cc++) {
        for (let rr = 1; rr <= checkRows; rr++) {
          if (hasRealSlotBevel(bevelD, Ht, w, h, cc, rr)) bevCells++;
        }
      }
      const parityBonus = (minOdd < minEven ? 6 : -4) + (maxEven >= maxOdd ? 3 : -2);
      const sc = inWin.length * 4 + bevCells * 1.5 + parityBonus;
      if (sc > bestAlignScore) {
        bestAlignScore = sc;
        bestAlign = { cStart, shiftU: su, H: Ht, maxR: Math.round(maxRow) };
      }
    }
  }

  if (!bestAlign) return null;

  // Check if row 0 (below tentative row 1) actually has >= 3 real bevel-supported slots
  let { cStart, shiftU, H, maxR } = bestAlign;
  let r0Sup = 0;
  for (let cc = 1; cc <= HIVE_COLS; cc++) {
    if (hasRealSlotBevel(bevelD, H, w, h, cc, 0)) r0Sup++;
  }
  if (r0Sup >= 3 && maxR < HIVE_MAX_ROWS) {
    shiftU += 2;
    const srcPts: [number, number][] = [];
    const dstPts: [number, number][] = [];
    for (const [idx, [dc, du]] of assigned.entries()) {
      const cc = dc - cStart + 1;
      if (cc < 1 || cc > HIVE_COLS) continue;
      const rr = (du + shiftU - (cc % 2 === 0 ? 1 : 0)) / 2;
      if (!Number.isInteger(rr) || rr < 1 || rr > HIVE_MAX_ROWS) continue;
      srcPts.push(canonicalXY(cc, rr));
      dstPts.push(peaks[idx]);
    }
    const H2 = fitHomography(srcPts, dstPts);
    if (H2) H = H2;
  }

  let actualRows = 5;
  for (let rr = 6; rr <= HIVE_MAX_ROWS; rr++) {
    for (let cc = 1; cc <= HIVE_COLS; cc++) {
      if (hasRealSlotBevel(bevelD, H, w, h, cc, rr)) {
        actualRows = rr;
        break;
      }
    }
  }

  return { H, rows: actualRows, bevelD };
}

function homographyFromCorners(corners: ManualGridSpec): number[] {
  const rows = Math.max(5, Math.min(HIVE_MAX_ROWS, Math.round(corners.rows)));
  const src: [number, number][] = [
    canonicalXY(1, rows),
    canonicalXY(5, rows),
    canonicalXY(1, 1),
    canonicalXY(5, 1),
  ];
  const dst: [number, number][] = [
    [corners.tl.x, corners.tl.y],
    [corners.tr.x, corners.tr.y],
    [corners.bl.x, corners.bl.y],
    [corners.br.x, corners.br.y],
  ];
  return fitHomography(src, dst) || [1, 0, 0, 0, 1, 0, 0, 0, 1];
}

function cornersFromNormH(normH: readonly number[], rows: number): ManualGridSpec {
  const [tlx, tly] = applyHomography(normH, ...canonicalXY(1, rows));
  const [trx, try_] = applyHomography(normH, ...canonicalXY(5, rows));
  const [blx, bly] = applyHomography(normH, ...canonicalXY(1, 1));
  const [brx, bry] = applyHomography(normH, ...canonicalXY(5, 1));
  const clamp = (v: number) => Math.max(0.01, Math.min(0.99, v));
  return {
    tl: { x: clamp(tlx), y: clamp(tly) },
    tr: { x: clamp(trx), y: clamp(try_) },
    bl: { x: clamp(blx), y: clamp(bly) },
    br: { x: clamp(brx), y: clamp(bry) },
    rows,
  };
}

/**
 * Pure RGBA core entry point (DOM-free — testable directly in Node/Vitest!).
 */
export function detectHiveFromRgba(
  fullRgba: Uint8ClampedArray,
  wFull: number,
  hFull: number,
  bank: CachedTemplateBank,
  options?: { manualCorners?: ManualGridSpec },
): DetectionResult {
  const t0 = performance.now();
  const workScale = Math.min(1, 560 / Math.max(wFull, hFull));
  const wWork = Math.max(1, Math.round(wFull * workScale));
  const hWork = Math.max(1, Math.round(hFull * workScale));

  let normH: number[];
  let rows: number;
  let gridFound = false;
  let bevelD: Uint8Array | null = null;
  let workH: number[] | null = null;

  if (options?.manualCorners) {
    rows = Math.max(5, Math.min(HIVE_MAX_ROWS, Math.round(options.manualCorners.rows)));
    normH = homographyFromCorners(options.manualCorners);
    gridFound = true;
  } else {
    const workRgba =
      wWork === wFull && hWork === hFull
        ? fullRgba
        : resizeBilinearRgba(fullRgba, wFull, hFull, wWork, hWork);
    const found = autoFindHiveGrid(workRgba, wWork, hWork);

    if (found) {
      gridFound = true;
      rows = found.rows;
      bevelD = found.bevelD;
      workH = found.H;
      normH = [
        found.H[0] / wWork, found.H[1] / wWork, found.H[2] / wWork,
        found.H[3] / hWork, found.H[4] / hWork, found.H[5] / hWork,
        found.H[6], found.H[7], found.H[8],
      ];
    } else {
      rows = 5;
      const fallback: ManualGridSpec = {
        tl: { x: 0.22, y: 0.22 },
        tr: { x: 0.78, y: 0.22 },
        bl: { x: 0.22, y: 0.68 },
        br: { x: 0.78, y: 0.68 },
        rows: 5,
      };
      normH = homographyFromCorners(fallback);
    }
  }

  const hive = createEmptyHive(0);
  const patchBuf = new Float32Array(T_SZ * T_SZ * 3);
  const lowConfidenceIndices: number[] = [];
  let detectedBees = 0;

  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= HIVE_COLS; c++) {
      const idx = slotIndex(c, r);

      if (gridFound && bevelD && workH && !options?.manualCorners) {
        const hasBevel = hasRealSlotBevel(bevelD, workH, wWork, hWork, c, r);
        if (!hasBevel) {
          hive.slots[idx] = { beeId: 0, gifted: false, mutationId: 0, unlocked: r <= 5 };
          continue;
        }
      }

      samplePatchRGB(fullRgba, wFull, hFull, normH, c, r, patchBuf);
      const res = classifyPatch(patchBuf, bank);
      hive.slots[idx] = {
        beeId: res.beeId,
        gifted: res.gifted,
        mutationId: res.mutationId,
        unlocked: true,
        confidence: res.confidence,
      };
      if (res.beeId > 0) {
        detectedBees++;
        if (res.confidence < 0.62) {
          lowConfidenceIndices.push(idx);
        }
      }
    }
  }

  const corners = options?.manualCorners ? { ...options.manualCorners, rows } : cornersFromNormH(normH, rows);
  const elapsedMs = Math.round(performance.now() - t0);

  return {
    hive,
    rows,
    gridFound,
    corners,
    normH,
    detectedBees,
    lowConfidenceIndices,
    elapsedMs,
    warning: gridFound
      ? undefined
      : 'Could not auto-lock onto the honeycomb grid cleanly. Drag the 4 corner handles to align with your hive and tap Re-Scan.',
  };
}

/**
 * Main browser entry point: detects hive grid + every slot's bee type, gifted status, and mutation
 * completely client-side. Uses bounded canvases and explicitly zeroes them before returning.
 */
export async function detectHiveFromImage(
  source: HTMLImageElement | ImageBitmap | HTMLCanvasElement,
  options?: { manualCorners?: ManualGridSpec; spriteUrl?: string },
): Promise<DetectionResult> {
  const bank = await ensureTemplateBank(options?.spriteUrl);

  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height;

  // Bounded full-resolution canvas (max 1024px edge to protect mobile RAM!)
  const fullScale = Math.min(1, 1024 / Math.max(srcW, srcH));
  const wFull = Math.max(1, Math.round(srcW * fullScale));
  const hFull = Math.max(1, Math.round(srcH * fullScale));

  const fullCanvas = document.createElement('canvas');
  fullCanvas.width = wFull;
  fullCanvas.height = hFull;
  const fullCtx = fullCanvas.getContext('2d', { willReadFrequently: true });
  if (!fullCtx) throw new Error('Failed to create canvas context');
  fullCtx.drawImage(source, 0, 0, wFull, hFull);
  const fullRgba = fullCtx.getImageData(0, 0, wFull, hFull).data;

  // Immediately release canvas backing store after extracting pixel array
  fullCanvas.width = 0;
  fullCanvas.height = 0;

  return detectHiveFromRgba(fullRgba, wFull, hFull, bank, options);
}
