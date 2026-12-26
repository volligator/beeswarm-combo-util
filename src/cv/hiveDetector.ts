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
  outerTopIndices: Int32Array;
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
    Rare: Math.max(0, sat - 0.10) * 3.8 + Math.max(0, 0.62 - val) * 2.0,
    Epic: hueDist(hue, 53) / 30 + Math.max(0, 0.55 - sat) * 2.5 + Math.max(0, 0.78 - val) * 1.5,
    Common: hueDist(hue, 43) / 30 + Math.max(0, 0.45 - sat) * 2.0 + Math.max(0, val - 0.9) * 1.2,
    Event: hueDist(hue, 98) / 40 + Math.max(0, 0.28 - sat) * 2.5,
    Legendary: hueDist(hue, 180) / 35 + Math.max(0, 0.25 - sat) * 2.5,
    Mythic: hueDist(hue, 262) / 48 + Math.max(0, 0.10 - sat) * 2.8,
  };
}

function buildIndexMasks() {
  const inner: number[] = [];
  const ringTop: number[] = [];
  const ringBot: number[] = [];
  const outerTop: number[] = [];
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
      if (inHex(1.00) && !inHex(0.78) && !inLevelZone) {
        if (y < CX_T) outerTop.push(idx);
        else outerBot.push(idx);
      }
      if (x >= T_SZ * 0.02 && x <= T_SZ * 0.35 && y >= T_SZ * 0.43 && y <= T_SZ * 0.85) {
        mut.push(idx);
      }
    }
  }

  return {
    innerIndices: Int32Array.from(inner),
    ringTopIndices: Int32Array.from(ringTop),
    ringBotIndices: Int32Array.from(ringBot),
    outerTopIndices: Int32Array.from(outerTop),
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

  // 6. Gifted glow detection: neon lemon-yellow rim (hv 47..66, clearly distinct from 32..45 orange-gold bevel!).
  // Supports bottom-up tilt (top rim bright), top-down tilt (bottom rim bright), and combo outlines (covering half).
  const neonGlowFrac = (indices: Int32Array) => {
    let hits = 0;
    for (let i = 0; i < indices.length; i++) {
      const o3 = indices[i] * 3;
      const [hv, sv, vv] = rgbToHsv(patch[o3], patch[o3 + 1], patch[o3 + 2]);
      if (hv >= 47 && hv <= 66 && sv >= 0.42 && vv >= 0.84) hits++;
    }
    return hits / Math.max(1, indices.length);
  };
  const inT = neonGlowFrac(bank.ringTopIndices);
  const inB = neonGlowFrac(bank.ringBotIndices);
  const outT = neonGlowFrac(bank.outerTopIndices);
  const outB = neonGlowFrac(bank.outerBotIndices);

  let gifted = false;
  if (bestBee.rarity === 'Epic') {
    // Epic bees already have a yellow face inside inHex(0.75); require neon glow spilling onto the outer bevel!
    gifted = outT >= 0.28 || outB >= 0.55 || (outT >= 0.16 && outB >= 0.42);
  } else {
    // Non-Epic rarities: check inner rim only (avoids false positives from an adjacent Gifted neighbor's outer bevel!)
    gifted = Math.max(inT, inB) >= 0.30 || (inT >= 0.16 && inB >= 0.16);
  }

  // 7. Mutation detection: inspect ONLY bright digit-core pixels directly bordered by dark black digit-outline pixels!
  let whiteCore = 0;
  let coloredCore = 0;
  const digitCorePixels: [number, number, number][] = [];
  const beeBg = INGAME_RARITY_RGB[bestBee.rarity];

  for (let i = 0; i < bank.mutIndices.length; i++) {
    const idx = bank.mutIndices[i];
    const o3 = idx * 3;
    const r = patch[o3];
    const g = patch[o3 + 1];
    const b = patch[o3 + 2];
    const [, s, v] = rgbToHsv(r, g, b);
    if (v < 0.48) continue;

    // Require a dark black digit-outline pixel within 2px (rejects plain hex background / face decals!)
    const x = idx % T_SZ;
    const y = (idx - x) / T_SZ;
    let hasDarkOutline = false;
    for (let oy = -2; oy <= 2 && !hasDarkOutline; oy++) {
      const ny = y + oy;
      if (ny < 0 || ny >= T_SZ) continue;
      for (let ox = -2; ox <= 2; ox++) {
        const nx = x + ox;
        if (nx < 0 || nx >= T_SZ) continue;
        const no3 = (ny * T_SZ + nx) * 3;
        const mx = Math.max(patch[no3], patch[no3 + 1], patch[no3 + 2]);
        if (mx < 68) {
          hasDarkOutline = true;
          break;
        }
      }
    }
    if (!hasDarkOutline) continue;

    if (s < 0.28 && v > 0.65) {
      whiteCore++;
    } else if (s >= 0.34) {
      // Ignore pixels that just match the bee's own rarity background color
      const distBg = Math.hypot(r - beeBg[0], g - beeBg[1], b - beeBg[2]);
      if (distBg > 62) {
        coloredCore++;
        digitCorePixels.push([r, g, b]);
      }
    }
  }

  let mutationId = 0;
  if (whiteCore < 4 && coloredCore >= 6 && coloredCore > whiteCore * 2) {
    let bestMut = 0;
    let bestCnt = 0;
    for (const mut of MUTATIONS) {
      // Skip yellow/gold/brown mutations that collide with golden hive bevel glow
      if (mut.id === 3 || mut.id === 5 || mut.id === 7) continue;
      // Guard against bee rarity bg or face tint false positives
      const mutVsBg = Math.hypot(mut.rgb[0] - beeBg[0], mut.rgb[1] - beeBg[1], mut.rgb[2] - beeBg[2]);
      if (mutVsBg < 78) continue;
      let cnt = 0;
      for (let k = 0; k < digitCorePixels.length; k++) {
        const [r, g, b] = digitCorePixels[k];
        const dist = Math.hypot(r - mut.rgb[0], g - mut.rgb[1], b - mut.rgb[2]);
        if (dist < 64) cnt++;
      }
      if (cnt > bestCnt && cnt >= 6) {
        bestCnt = cnt;
        bestMut = mut.id;
      }
    }
    mutationId = bestMut;
  }

  return { beeId: bestBee.id, gifted, mutationId, confidence };
}

function slotInteriorScore(
  rgbaWork: Uint8ClampedArray,
  bevelD: Uint8Array,
  H: readonly number[],
  w: number,
  h: number,
  c: number,
  r: number,
): number {
  const [gx, gy] = canonicalXY(c, r);
  const [cx, cy] = applyHomography(H, gx, gy);
  if (cx < 2 || cx >= w - 2 || cy < 2 || cy >= h - 2) return -2.0;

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
  const hasBevel = topHits >= 2 && botHits >= 2 && topHits + botHits >= 7;

  // Sample 13 points across interior to measure bee-face texture / contrast & non-wall color
  const offsets: readonly [number, number][] = [
    [0, 0], [0.35, 0], [-0.35, 0], [0, 0.35], [0, -0.35],
    [0.25, 0.25], [-0.25, 0.25], [0.25, -0.25], [-0.25, -0.25],
    [0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5],
  ];
  let sumL = 0;
  let sumL2 = 0;
  let darkHits = 0;
  let rarityColorHits = 0;
  for (const [ox, oy] of offsets) {
    const [px, py] = applyHomography(H, gx + ox, gy + oy);
    const ix = Math.max(0, Math.min(w - 1, Math.round(px)));
    const iy = Math.max(0, Math.min(h - 1, Math.round(py)));
    const p4 = (iy * w + ix) * 4;
    const rv = rgbaWork[p4];
    const gv = rgbaWork[p4 + 1];
    const bv = rgbaWork[p4 + 2];
    const lum = 0.299 * rv + 0.587 * gv + 0.114 * bv;
    sumL += lum;
    sumL2 += lum * lum;
    if (lum < 75) darkHits++;
    const [hv, sv, vv] = rgbToHsv(rv, gv, bv);
    // Non-yellow-wall distinct bee rarity interior colors (Rare white, Leg cyan, Mythic purple, Event green, Epic bright lemon)
    if (
      (sv < 0.18 && vv > 0.68) ||
      (hv >= 75 && hv <= 290 && sv >= 0.16 && vv > 0.55) ||
      (hv >= 51 && hv <= 64 && sv >= 0.85 && vv > 0.90)
    ) {
      rarityColorHits++;
    }
  }
  const meanL = sumL / offsets.length;
  const stdL = Math.sqrt(Math.max(0, sumL2 / offsets.length - meanL * meanL));

  if (hasBevel && (stdL > 24 || darkHits >= 1 || rarityColorHits >= 4)) {
    return 3.0; // High-confidence filled bee slot!
  }
  if (hasBevel) {
    return 1.2; // Likely empty dark-olive slot
  }
  if (stdL < 14 && darkHits === 0) {
    return -1.8; // Plain uniform wall! Strongly penalize shifting grid onto wall!
  }
  return -0.4;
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
    if (hv >= 30 && hv <= 47.2 && sv >= 0.85 && vv >= 0.24) {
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
      if (s > 2.2) posVals.push(s);
    }
  }
  if (posVals.length < 20) return null;
  posVals.sort((a, b) => a - b);
  const estR2 = posVals[Math.min(posVals.length - 1, Math.floor(posVals.length * 0.98))];
  // Perspective-adaptive minimum peak distance (supports 2x smaller bottom hexes on tall tilted hives!)
  const minPeakD = Math.max(3.2, estR2 * 0.30);

  // Strict 3x3 local maxima with local radius stored
  const rawPeaks: { x: number; y: number; r: number }[] = [];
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
        rawPeaks.push({ x: x * 2, y: y * 2, r: v * 2 });
      }
    }
  }
  rawPeaks.sort((a, b) => b.r - a.r);

  // Perspective-adaptive local NMS: kills intra-hex sub-peaks (e.g. beequip icons) while keeping adjacent hexes (~2.35*r apart)!
  const peaks: { x: number; y: number; r: number }[] = [];
  for (const pk of rawPeaks) {
    let ok = true;
    for (const op of peaks) {
      const minDist = 1.52 * Math.max(pk.r, op.r);
      const dx = pk.x - op.x;
      const dy = pk.y - op.y;
      if (dx * dx + dy * dy < minDist * minDist) {
        ok = false;
        break;
      }
    }
    if (ok) peaks.push(pk);
  }
  // Filter peaks strictly to those surrounded by honeycomb bevel evidence
  const bevelD = dilateBinary(bevelWithEmpty, w, h, 2);
  const cleanPeaks = peaks.filter((pk) => {
    let hits = 0;
    const rad = pk.r * 1.15;
    for (let k = 0; k < 8; k++) {
      const ang = (k * Math.PI) / 4;
      const ix = Math.round(pk.x + Math.cos(ang) * rad);
      const iy = Math.round(pk.y + Math.sin(ang) * rad);
      if (ix >= 0 && ix < w && iy >= 0 && iy < h && bevelD[iy * w + ix]) hits++;
    }
    return hits >= 4;
  });
  const activePeaks = cleanPeaks.length >= 4 ? cleanPeaks : peaks;
  if (activePeaks.length < 4) return null;

  // Estimate per-peak local hex neighborhood (supports up to ~25 deg camera roll + 2.5x keystone tilt!)
  const sectorCenters = [-90, 90, -30, 30, -150, 150];
  const angDiff = (a: number, b: number) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

  interface LocalNeighborhood {
    idx: number;
    score: number;
    vRow: [number, number];
    vCol: [number, number];
  }

  const seedCandidates: LocalNeighborhood[] = [];

  for (let i = 0; i < activePeaks.length; i++) {
    const pi = activePeaks[i];
    const minD = Math.max(12, pi.r * 1.65);
    const maxD = Math.max(26, pi.r * 3.55);

    const secBest: ([number, number, number] | null)[] = [null, null, null, null, null, null];
    for (let j = 0; j < activePeaks.length; j++) {
      if (i === j) continue;
      const dx = activePeaks[j].x - pi.x;
      const dy = activePeaks[j].y - pi.y;
      const dd = Math.hypot(dx, dy);
      if (dd < minD || dd > maxD) continue;
      const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
      for (let s = 0; s < 6; s++) {
        if (angDiff(ang, sectorCenters[s]) < 29) {
          if (!secBest[s] || dd < secBest[s]![2]) {
            secBest[s] = [dx, dy, dd];
          }
          break;
        }
      }
    }

    const foundDists = secBest.filter((v): v is [number, number, number] => v !== null).map((v) => v[2]);
    if (foundDists.length < 3) continue;
    foundDists.sort((a, b) => a - b);
    const medD = foundDists[Math.floor(foundDists.length / 2)];
    let consistent = 0;
    for (let s = 0; s < 6; s++) {
      if (secBest[s] && Math.abs(secBest[s]![2] - medD) <= medD * 0.28) {
        consistent++;
      } else {
        secBest[s] = null;
      }
    }
    if (consistent < 3) continue;

    const upVecs: [number, number][] = [];
    if (secBest[0]) upVecs.push([secBest[0][0], secBest[0][1]]);
    if (secBest[1]) upVecs.push([-secBest[1][0], -secBest[1][1]]);
    if (secBest[2] && secBest[3]) upVecs.push([secBest[2][0] - secBest[3][0], secBest[2][1] - secBest[3][1]]);
    if (secBest[4] && secBest[5]) upVecs.push([secBest[4][0] - secBest[5][0], secBest[4][1] - secBest[5][1]]);
    if (upVecs.length === 0) continue;

    const vRow: [number, number] = [
      upVecs.reduce((a, v) => a + v[0], 0) / upVecs.length,
      upVecs.reduce((a, v) => a + v[1], 0) / upVecs.length,
    ];

    const colVecs: [number, number][] = [];
    if (secBest[2]) colVecs.push([secBest[2][0] - 0.5 * vRow[0], secBest[2][1] - 0.5 * vRow[1]]);
    if (secBest[3]) colVecs.push([secBest[3][0] + 0.5 * vRow[0], secBest[3][1] + 0.5 * vRow[1]]);
    if (secBest[4]) colVecs.push([-secBest[4][0] + 0.5 * vRow[0], -secBest[4][1] + 0.5 * vRow[1]]);
    if (secBest[5]) colVecs.push([-secBest[5][0] - 0.5 * vRow[0], -secBest[5][1] - 0.5 * vRow[1]]);
    const vCol: [number, number] =
      colVecs.length > 0
        ? [
            colVecs.reduce((a, v) => a + v[0], 0) / colVecs.length,
            colVecs.reduce((a, v) => a + v[1], 0) / colVecs.length,
          ]
        : [-vRow[1] * 0.866, vRow[0] * 0.866];

    // Check hex aspect geometry: |vCol| should be roughly 0.72..1.05 * |vRow|
    const rLen = Math.hypot(vRow[0], vRow[1]);
    const cLen = Math.hypot(vCol[0], vCol[1]);
    if (rLen < 12 || cLen < rLen * 0.55 || cLen > rLen * 1.25) continue;

    const sc = consistent * 10 + pi.r * 0.15;
    seedCandidates.push({ idx: i, score: sc, vRow, vCol });
  }

  seedCandidates.sort((a, b) => b.score - a.score);

  // Fallback global mode seed if needed
  if (seedCandidates.length === 0) {
    const estPitch = estR2 * 2 * 2.15;
    const vertCands: [number, number, number][] = [];
    const ruCands: [number, number, number][] = [];
    const rdCands: [number, number, number][] = [];
    for (let i = 0; i < activePeaks.length; i++) {
      for (let j = 0; j < activePeaks.length; j++) {
        if (i === j) continue;
        const dx = activePeaks[j].x - activePeaks[i].x;
        const dy = activePeaks[j].y - activePeaks[i].y;
        const dd = Math.hypot(dx, dy);
        if (dd < estPitch * 0.55 || dd > estPitch * 1.75) continue;
        const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (ang > -115 && ang < -65) vertCands.push([dx, dy, dd]);
        else if (ang > -58 && ang < -6) ruCands.push([dx, dy, dd]);
        else if (ang > 6 && ang < 58) rdCands.push([dx, dy, dd]);
      }
    }
    const vRow = bestModeVector(vertCands);
    if (!vRow) return null;
    const vRU = bestModeVector(ruCands);
    const vRD = bestModeVector(rdCands);
    const vCol: [number, number] =
      vRU && vRD
        ? [0.5 * (vRU[0] + vRD[0]), 0.5 * (vRU[1] + vRD[1])]
        : vRU
          ? [vRU[0] - 0.5 * vRow[0], vRU[1] - 0.5 * vRow[1]]
          : vRD
            ? [vRD[0] + 0.5 * vRow[0], vRD[1] + 0.5 * vRow[1]]
            : [-vRow[1] * 0.866, vRow[0] * 0.866];
    seedCandidates.push({ idx: 0, score: 0, vRow, vCol });
  }

  // Run Perspective-Adaptive BFS from up to 10 diverse seeds and keep the richest non-degenerate lattice!
  const relXY = (dc: number, du: number): [number, number] => [dc * 1.5, -du * (SQRT3 / 2)];
  const stepDirs: readonly [number, number][] = [
    [0, 2], [0, -2], [1, 1], [1, -1], [-1, 1], [-1, -1],
  ];

  const growFromSeed = (seed: LocalNeighborhood): Map<number, [number, number]> => {
    const assigned = new Map<number, [number, number]>();
    const usedCell = new Set<string>();
    const localBases = new Map<number, { vRow: [number, number]; vCol: [number, number] }>();

    assigned.set(seed.idx, [0, 0]);
    usedCell.add('0,0');
    localBases.set(seed.idx, { vRow: seed.vRow, vCol: seed.vCol });

    let runningH: number[] | null = null;
    const refitRunningH = () => {
      if (assigned.size < 9) return;
      let mnC = 1e9, mxC = -1e9, mnU = 1e9, mxU = -1e9;
      const sp: [number, number][] = [];
      const dp: [number, number][] = [];
      for (const [idx, [dc, du]] of assigned.entries()) {
        if (dc < mnC) mnC = dc;
        if (dc > mxC) mxC = dc;
        if (du < mnU) mnU = du;
        if (du > mxU) mxU = du;
        sp.push(relXY(dc, du));
        dp.push([activePeaks[idx].x, activePeaks[idx].y]);
      }
      // Require non-degenerate 2D spread (>= 3 cols & >= 3 rows) before trusting an 8-DOF homography!
      if (mxC - mnC < 2 || mxU - mnU < 4) return;
      const candH = fitHomography(sp, dp);
      if (!candH) return;
      const errs = sp.map((p, k) => {
        const [px, py] = applyHomography(candH, p[0], p[1]);
        return Math.hypot(px - dp[k][0], py - dp[k][1]);
      });
      errs.sort((a, b) => a - b);
      const seedLen = Math.hypot(seed.vRow[0], seed.vRow[1]);
      if (errs[Math.floor(errs.length / 2)] < seedLen * 0.25) {
        runningH = candH;
      }
    };

    const q: number[] = [seed.idx];
    const refitThresholds = new Set([10, 16, 24, 34, 44]);

    while (q.length > 0) {
      const cur = q.shift()!;
      const [cc, cu] = assigned.get(cur)!;
      const basis = localBases.get(cur)!;
      const curPk = activePeaks[cur];

      for (const [dc, du] of stepDirs) {
        const nc = cc + dc;
        const nu = cu + du;
        const cKey = `${nc},${nu}`;
        if (usedCell.has(cKey)) continue;

        let tx: number;
        let ty: number;
        if (runningH) {
          [tx, ty] = applyHomography(runningH, ...relXY(nc, nu));
        } else {
          const vx = dc * basis.vCol[0] + (du / 2) * basis.vRow[0];
          const vy = dc * basis.vCol[1] + (du / 2) * basis.vRow[1];
          tx = curPk.x + vx;
          ty = curPk.y + vy;
        }
        const stepLen = Math.hypot(tx - curPk.x, ty - curPk.y);
        const tol = Math.max(8, stepLen * 0.35);

        let bestJ = -1;
        let bestD = tol;
        for (let j = 0; j < activePeaks.length; j++) {
          if (assigned.has(j)) continue;
          const d = Math.hypot(activePeaks[j].x - tx, activePeaks[j].y - ty);
          if (d < bestD) {
            bestD = d;
            bestJ = j;
          }
        }

        if (bestJ >= 0) {
          assigned.set(bestJ, [nc, nu]);
          usedCell.add(cKey);
          const scaleRatio = Math.max(0.75, Math.min(1.33, activePeaks[bestJ].r / Math.max(4, curPk.r)));
          const nextRow: [number, number] = [basis.vRow[0] * scaleRatio, basis.vRow[1] * scaleRatio];
          const nextCol: [number, number] = [basis.vCol[0] * scaleRatio, basis.vCol[1] * scaleRatio];
          if (dc === 0 && du === 2) {
            nextRow[0] = 0.6 * (activePeaks[bestJ].x - curPk.x) + 0.4 * nextRow[0];
            nextRow[1] = 0.6 * (activePeaks[bestJ].y - curPk.y) + 0.4 * nextRow[1];
          } else if (dc === 0 && du === -2) {
            nextRow[0] = 0.6 * (curPk.x - activePeaks[bestJ].x) + 0.4 * nextRow[0];
            nextRow[1] = 0.6 * (curPk.y - activePeaks[bestJ].y) + 0.4 * nextRow[1];
          }
          localBases.set(bestJ, { vRow: nextRow, vCol: nextCol });
          q.push(bestJ);

          if (refitThresholds.has(assigned.size)) {
            refitRunningH();
          }
        }
      }
    }

    // H-Guided Global Re-Snapping (2 rounds)
    refitRunningH();
    if (runningH) {
      for (let round = 0; round < 2; round++) {
        let mnC = 1e9, mxC = -1e9, mnU = 1e9, mxU = -1e9;
        for (const [dc, du] of assigned.values()) {
          if (dc < mnC) mnC = dc;
          if (dc > mxC) mxC = dc;
          if (du < mnU) mnU = du;
          if (du > mxU) mxU = du;
        }
        const nextAssigned = new Map<number, [number, number]>();
        for (let dc = mnC - 2; dc <= mxC + 2; dc++) {
          for (let du = mnU - 4; du <= mxU + 4; du++) {
            if (((dc + du) % 2 + 2) % 2 !== 0) continue;
            const [tx, ty] = applyHomography(runningH, ...relXY(dc, du));
            if (tx < 0 || tx >= w || ty < 0 || ty >= h) continue;
            const [txUp, tyUp] = applyHomography(runningH, ...relXY(dc, du + 2));
            const localPitch = Math.hypot(txUp - tx, tyUp - ty);
            const tol = Math.max(7, localPitch * 0.34);
            let bestJ = -1;
            let bestD = tol;
            for (let j = 0; j < activePeaks.length; j++) {
              if (nextAssigned.has(j)) continue;
              const d = Math.hypot(activePeaks[j].x - tx, activePeaks[j].y - ty);
              if (d < bestD) {
                bestD = d;
                bestJ = j;
              }
            }
            if (bestJ >= 0) {
              nextAssigned.set(bestJ, [dc, du]);
            }
          }
        }
        if (nextAssigned.size >= assigned.size) {
          assigned.clear();
          for (const [k, v] of nextAssigned.entries()) assigned.set(k, v);
          refitRunningH();
        }
      }
    }

    return assigned;
  };

  // Evaluate up to 10 diverse seeds and pick the lattice spanning the most cells (capped to 5-col window)
  let assigned = new Map<number, [number, number]>();
  let bestLatticeScore = -1;
  const maxSeeds = Math.min(10, seedCandidates.length);
  for (let si = 0; si < maxSeeds; si++) {
    const cand = growFromSeed(seedCandidates[si]);
    // Score by max cells within any 5-column window (preferring full 5-column span!)
    const colCounts = new Map<number, number>();
    for (const [dc] of cand.values()) colCounts.set(dc, (colCounts.get(dc) || 0) + 1);
    let bestWin = 0;
    let bestCols = 0;
    for (const c0 of colCounts.keys()) {
      let sum = 0;
      let cols = 0;
      for (let dc = c0; dc <= c0 + 4; dc++) {
        const cnt = colCounts.get(dc) || 0;
        if (cnt > 0) { sum += cnt; cols++; }
      }
      if (sum + cols * 2 > bestWin + bestCols * 2) {
        bestWin = sum;
        bestCols = cols;
      }
    }
    const sc = bestWin * 3 + bestCols * 5;
    if (sc > bestLatticeScore) {
      bestLatticeScore = sc;
      assigned = cand;
    }
    if (bestWin >= Math.min(48, activePeaks.length - 1) && bestCols === 5) break;
  }

  const allCells = Array.from(assigned.values());
  let minDc = 1e9;
  let maxDc = -1e9;
  for (const [dc] of allCells) {
    if (dc < minDc) minDc = dc;
    if (dc > maxDc) maxDc = dc;
  }

  // Align 5-column BSS window & bottom row using bee-interior evidence + wall penalty + exact parity!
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

    // Exhaustively test vertical shifts around bottom & top peaks (step 2 preserves hex parity)
    const candShifts = new Set<number>();
    for (let k = -3; k <= 3; k++) {
      candShifts.add(2 - minOdd + k * 2);
      candShifts.add(3 - minEven + k * 2);
    }
    candShifts.add(21 - maxEven);
    candShifts.add(20 - maxOdd);

    for (const su of candShifts) {
      const srcPts: [number, number][] = [];
      const dstPts: [number, number][] = [];
      let maxRow = 0;
      let validCount = 0;
      for (const [idx, [dc, du]] of assigned.entries()) {
        const cc = dc - cStart + 1;
        if (cc < 1 || cc > HIVE_COLS) continue;
        const rr = (du + su - (cc % 2 === 0 ? 1 : 0)) / 2;
        if (!Number.isInteger(rr) || rr < 1 || rr > HIVE_MAX_ROWS) continue;
        validCount++;
        if (rr > maxRow) maxRow = rr;
        srcPts.push(canonicalXY(cc, rr));
        dstPts.push([activePeaks[idx].x, activePeaks[idx].y]);
      }
      if (validCount < 4) continue;

      const Ht = fitHomography(srcPts, dstPts);
      if (!Ht) continue;

      // Score EVERY cell in 1..5 x 1..checkRows with actual bee-slot evidence (penalizing plain wall!)
      let interiorSum = 0;
      const checkRows = Math.max(5, Math.min(HIVE_MAX_ROWS, maxRow));
      for (let cc = 1; cc <= HIVE_COLS; cc++) {
        for (let rr = 1; rr <= checkRows; rr++) {
          interiorSum += slotInteriorScore(rgbaWork, bevelD, Ht, w, h, cc, rr);
        }
      }
      let r1Real = 0;
      let r1OddReal = 0;
      for (let cc = 1; cc <= HIVE_COLS; cc++) {
        if (slotInteriorScore(rgbaWork, bevelD, Ht, w, h, cc, 1) >= 1.2) {
          r1Real++;
          if (cc % 2 === 1) r1OddReal++;
        }
      }
      // Strongly penalize alignments where row 1 sits below the real hive (empty wall / floor)
      const r1Penalty = r1Real < 3 || r1OddReal < 2 ? -35 : 0;

      const parityBonus = (minOdd < minEven ? 8 : -5) + (maxEven >= maxOdd ? 4 : -2);
      const sc = validCount * 4.5 + interiorSum * 1.6 + r1Real * 3.0 + r1Penalty + parityBonus;
      if (sc > bestAlignScore) {
        bestAlignScore = sc;
        bestAlign = { cStart, shiftU: su, H: Ht, maxR: maxRow };
      }
    }
  }

  if (!bestAlign) return null;

  const { H } = bestAlign;

  let actualRows = 5;
  for (let rr = 6; rr <= HIVE_MAX_ROWS; rr++) {
    for (let cc = 1; cc <= HIVE_COLS; cc++) {
      if (slotInteriorScore(rgbaWork, bevelD, H, w, h, cc, rr) >= 2.0) {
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

  let workRgbaRef: Uint8ClampedArray | null = null;

  if (options?.manualCorners) {
    rows = Math.max(5, Math.min(HIVE_MAX_ROWS, Math.round(options.manualCorners.rows)));
    normH = homographyFromCorners(options.manualCorners);
    gridFound = true;
  } else {
    const workRgba =
      wWork === wFull && hWork === hFull
        ? fullRgba
        : resizeBilinearRgba(fullRgba, wFull, hFull, wWork, hWork);
    workRgbaRef = workRgba;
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

  // Determine unlocked slots using BSS column-monotonic rule:
  // Rows 1..5 (25 starter slots) are ALWAYS unlocked; any slot in col c below an unlocked slot in col c is ALWAYS unlocked!
  // This prevents combo outlines, blue balloons, or intense Gifted HDR bloom from punching fake LOCK holes inside the hive!
  const unlockedMask = new Uint8Array(HIVE_COLS * HIVE_MAX_ROWS);
  for (let c = 1; c <= HIVE_COLS; c++) {
    let highestUnlocked = 5;
    if (gridFound && bevelD && workH && workRgbaRef && !options?.manualCorners) {
      for (let r = rows; r >= 6; r--) {
        const hasBevel = hasRealSlotBevel(bevelD, workH, wWork, hWork, c, r);
        const hasBloomOrFace =
          !hasBevel && slotInteriorScore(workRgbaRef, bevelD, workH, wWork, hWork, c, r) >= 2.0;
        // Also check bright neon-yellow Gifted rim on top-row slots (rejects matte yellow walls & HUD bars)
        let hasNeonRim = false;
        if (!hasBevel && !hasBloomOrFace) {
          const [gx, gy] = canonicalXY(c, r);
          let topRimHits = 0;
          let botRimHits = 0;
          let darkOrColor = 0;
          for (let k = 0; k < 12; k++) {
            const ang = (k * Math.PI * 2) / 12;
            const [bx, by] = applyHomography(workH, gx + 0.92 * Math.cos(ang), gy + 0.92 * Math.sin(ang));
            const ix = Math.round(bx);
            const iy = Math.round(by);
            if (ix >= 0 && ix < wWork && iy >= 0 && iy < hWork) {
              const p4 = (iy * wWork + ix) * 4;
              const [hv, sv, vv] = rgbToHsv(workRgbaRef[p4], workRgbaRef[p4 + 1], workRgbaRef[p4 + 2]);
              if (bevelD[iy * wWork + ix] || (hv >= 44 && hv <= 66 && sv >= 0.48 && vv >= 0.88)) {
                if (Math.sin(ang) < 0) topRimHits++;
                else botRimHits++;
              }
            }
          }
          // Verify BOTH top & bottom rims exist AND interior is not plain wall (has bee face contrast or rarity hue)
          const [cx, cy] = applyHomography(workH, gx, gy);
          if (
            topRimHits >= 2 &&
            botRimHits >= 2 &&
            topRimHits + botRimHits >= 7 &&
            cx >= 2 &&
            cx < wWork - 2 &&
            cy >= 2 &&
            cy < hWork - 2
          ) {
            for (const [ox, oy] of [[0, 0], [0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
              const [px, py] = applyHomography(workH, gx + ox, gy + oy);
              const ix = Math.max(0, Math.min(wWork - 1, Math.round(px)));
              const iy = Math.max(0, Math.min(hWork - 1, Math.round(py)));
              const p4 = (iy * wWork + ix) * 4;
              const rv = workRgbaRef[p4], gv = workRgbaRef[p4 + 1], bv = workRgbaRef[p4 + 2];
              const lum = 0.299 * rv + 0.587 * gv + 0.114 * bv;
              const [hv, sv, vv] = rgbToHsv(rv, gv, bv);
              if (lum < 85 || (sv < 0.20 && vv > 0.68) || (hv >= 75 && hv <= 290 && sv >= 0.16 && vv > 0.50)) {
                darkOrColor++;
              }
            }
            if (darkOrColor >= 2) hasNeonRim = true;
          }
        }
        if (hasBevel || hasBloomOrFace || hasNeonRim) {
          highestUnlocked = r;
          break;
        }
      }
    } else {
      highestUnlocked = rows;
    }
    for (let r = 1; r <= highestUnlocked; r++) {
      unlockedMask[slotIndex(c, r)] = 1;
    }
  }

  const hive = createEmptyHive(0);
  const patchBuf = new Float32Array(T_SZ * T_SZ * 3);
  const lowConfidenceIndices: number[] = [];
  let detectedBees = 0;

  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= HIVE_COLS; c++) {
      const idx = slotIndex(c, r);

      if (!unlockedMask[idx]) {
        hive.slots[idx] = { beeId: 0, gifted: false, mutationId: 0, unlocked: false };
        continue;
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
