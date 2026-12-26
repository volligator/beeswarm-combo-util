import { createEmptyHive, HIVE_MAX_SLOTS, type HiveState } from './hive';
import {
  BUILTIN_PRESET_MAP,
  BUILTIN_PRESETS,
  STAT_META,
  type WeightKey,
  type WeightPreset,
  type WeightVector,
} from '../data/stats';
import { COMBO_BY_ID, COMBOS } from '../data/combos';

export interface UserConfig {
  hive: HiveState;
  presetId: string;
  weights: WeightVector;
  pinnedIds: string[];
  bannedIds: string[];
  customPresets: WeightPreset[];
  maxSwaps: number; // 0 = unlimited, 1..20 = budget
}

const COOKIE_HIVE = 'bsscombo_v1';
const COOKIE_PRESETS = 'bsscombo_presets_v1';
const COOKIE_MAX_AGE = 60 * 60 * 24 * 365; // 1 year

const WEIGHT_KEYS_ORDERED: readonly WeightKey[] = STAT_META.map((m) => m.key);
const PRESET_IDS_ORDERED: readonly string[] = BUILTIN_PRESETS.map((p) => p.id);

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
  const bin = atob(b64 + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/**
 * Encodes hive + active weights/preset + pinned/banned combos into a super compact string:
 * Prefix `BSS1:` + Base64URL payload.
 * Typical length: ~115 to ~220 chars (comfortably under Discord's 2000-char limit & 4KB cookie limit!).
 *
 * Binary layout:
 * - Byte 0: version (1)
 * - Byte 1: presetIdx (0..5 builtin, 255 = custom/other)
 * - Byte 2: maxSwaps (0..25)
 * - Bytes 3..77 (75 bytes): 50 slots * 12 bits packed (2 slots = 3 bytes):
 *     bits 0..5: beeId (0..46)
 *     bit 6: gifted (0..1)
 *     bit 7: unlocked (0..1)
 *     bits 8..11: mutationId (0..8)
 * - Byte 78: count of non-default weight deltas (0..29)
 *   - For each delta (3 bytes): [weightKeyIdx (1B), int16_be(round(val * 10)) (2B)]
 * - Next byte: pinned count (0..255) -> 1 byte combo idx each
 * - Next byte: banned count (0..255) -> 1 byte combo idx each
 */
export function encodeShareCode(config: Pick<UserConfig, 'hive' | 'presetId' | 'weights' | 'pinnedIds' | 'bannedIds' | 'maxSwaps'>): string {
  const presetIdx = PRESET_IDS_ORDERED.indexOf(config.presetId);
  const baseWeights =
    presetIdx >= 0 ? BUILTIN_PRESETS[presetIdx].weights : BUILTIN_PRESETS[0].weights;

  const deltas: [number, number][] = [];
  for (let i = 0; i < WEIGHT_KEYS_ORDERED.length; i++) {
    const k = WEIGHT_KEYS_ORDERED[i];
    const cur = Math.max(-32767, Math.min(32767, Math.round((config.weights[k] ?? 0) * 10)));
    const base = Math.max(-32767, Math.min(32767, Math.round((baseWeights[k] ?? 0) * 10)));
    if (cur !== base) {
      deltas.push([i, cur]);
    }
  }

  const pinnedIdx = config.pinnedIds
    .map((id) => COMBO_BY_ID[id]?.idx)
    .filter((n): n is number => n !== undefined)
    .slice(0, COMBOS.length);
  const bannedIdx = config.bannedIds
    .map((id) => COMBO_BY_ID[id]?.idx)
    .filter((n): n is number => n !== undefined)
    .slice(0, COMBOS.length);

  const totalLen = 3 + 75 + 1 + deltas.length * 3 + 1 + pinnedIdx.length + 1 + bannedIdx.length;
  const buf = new Uint8Array(totalLen);
  let p = 0;

  buf[p++] = 1; // version 1
  buf[p++] = presetIdx >= 0 ? presetIdx : 255;
  buf[p++] = Math.max(0, Math.min(25, Math.round(config.maxSwaps || 0)));

  // Pack 50 slots as 25 pairs -> 75 bytes
  for (let i = 0; i < HIVE_MAX_SLOTS; i += 2) {
    const a = config.hive.slots[i];
    const b = config.hive.slots[i + 1];
    const va =
      (a.beeId & 0x3f) |
      ((a.gifted ? 1 : 0) << 6) |
      (((a.unlocked || a.beeId > 0) ? 1 : 0) << 7) |
      ((a.mutationId & 0x0f) << 8);
    const vb =
      (b.beeId & 0x3f) |
      ((b.gifted ? 1 : 0) << 6) |
      (((b.unlocked || b.beeId > 0) ? 1 : 0) << 7) |
      ((b.mutationId & 0x0f) << 8);
    buf[p++] = va & 0xff;
    buf[p++] = ((va >> 8) & 0x0f) | ((vb & 0x0f) << 4);
    buf[p++] = (vb >> 4) & 0xff;
  }

  buf[p++] = deltas.length;
  for (const [ki, scaled] of deltas) {
    buf[p++] = ki;
    const u16 = scaled & 0xffff;
    buf[p++] = (u16 >> 8) & 0xff;
    buf[p++] = u16 & 0xff;
  }

  buf[p++] = pinnedIdx.length;
  for (const ci of pinnedIdx) buf[p++] = ci;

  buf[p++] = bannedIdx.length;
  for (const ci of bannedIdx) buf[p++] = ci;

  return 'BSS1:' + toBase64Url(buf);
}

export function decodeShareCode(
  raw: string,
): Pick<UserConfig, 'hive' | 'presetId' | 'weights' | 'pinnedIds' | 'bannedIds' | 'maxSwaps'> {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('BSS1:')) {
    throw new Error('Invalid code: must start with "BSS1:"');
  }
  const buf = fromBase64Url(trimmed.slice(5));
  if (buf.length < 81) {
    throw new Error('Invalid code: payload is truncated.');
  }
  let p = 0;
  const version = buf[p++];
  if (version !== 1) {
    throw new Error(`Unsupported code version: ${version}`);
  }
  const presetByte = buf[p++];
  const maxSwaps = Math.min(25, buf[p++]);

  const presetId =
    presetByte < PRESET_IDS_ORDERED.length ? PRESET_IDS_ORDERED[presetByte] : 'custom';
  const baseWeights =
    presetByte < BUILTIN_PRESETS.length
      ? BUILTIN_PRESETS[presetByte].weights
      : BUILTIN_PRESETS[0].weights;
  const weights: WeightVector = { ...baseWeights };

  const hive = createEmptyHive(0);
  for (let i = 0; i < HIVE_MAX_SLOTS; i += 2) {
    const b0 = buf[p++];
    const b1 = buf[p++];
    const b2 = buf[p++];
    const va = b0 | ((b1 & 0x0f) << 8);
    const vb = ((b1 >> 4) & 0x0f) | (b2 << 4);

    const decodeSlot = (v: number) => {
      const beeId = v & 0x3f;
      const gifted = ((v >> 6) & 1) === 1;
      const unlocked = ((v >> 7) & 1) === 1 || beeId > 0;
      const mutationId = (v >> 8) & 0x0f;
      return {
        beeId: beeId <= 46 ? beeId : 0,
        gifted: beeId > 0 ? gifted : false,
        mutationId: beeId > 0 && mutationId <= 8 ? mutationId : 0,
        unlocked,
      };
    };

    hive.slots[i] = decodeSlot(va);
    hive.slots[i + 1] = decodeSlot(vb);
  }

  const deltaCount = buf[p++];
  if (p + deltaCount * 3 > buf.length) {
    throw new Error('Invalid code: corrupted weights section.');
  }
  for (let i = 0; i < deltaCount; i++) {
    const ki = buf[p++];
    const hi = buf[p++];
    const lo = buf[p++];
    let val = (hi << 8) | lo;
    if (val >= 0x8000) val -= 0x10000;
    if (ki < WEIGHT_KEYS_ORDERED.length) {
      weights[WEIGHT_KEYS_ORDERED[ki]] = val / 10;
    }
  }

  const pinnedIds: string[] = [];
  if (p < buf.length) {
    const pc = buf[p++];
    if (p + pc > buf.length) throw new Error('Invalid code: truncated pinned combos section.');
    for (let i = 0; i < pc; i++) {
      const ci = buf[p++];
      if (ci < COMBOS.length) pinnedIds.push(COMBOS[ci].id);
    }
  }

  const bannedIds: string[] = [];
  if (p < buf.length) {
    const bc = buf[p++];
    if (p + bc > buf.length) throw new Error('Invalid code: truncated banned combos section.');
    for (let i = 0; i < bc; i++) {
      const ci = buf[p++];
      if (ci < COMBOS.length) bannedIds.push(COMBOS[ci].id);
    }
  }

  return { hive, presetId, weights, pinnedIds, bannedIds, maxSwaps };
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const prefix = `${name}=`;
  const parts = document.cookie.split(';');
  for (const raw of parts) {
    const s = raw.trim();
    if (s.startsWith(prefix)) {
      try {
        return decodeURIComponent(s.slice(prefix.length));
      } catch {
        return s.slice(prefix.length);
      }
    }
  }
  return null;
}

function writeCookie(name: string, value: string, maxAge = COOKIE_MAX_AGE): void {
  if (typeof document === 'undefined') return;
  const secure = typeof location !== 'undefined' && location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure}`;
}

export function createDefaultConfig(): UserConfig {
  return {
    hive: createEmptyHive(5),
    presetId: 'blue',
    weights: { ...BUILTIN_PRESET_MAP.blue.weights },
    pinnedIds: [],
    bannedIds: [],
    customPresets: [],
    maxSwaps: 0,
  };
}

export function hasSavedHiveCookie(): boolean {
  const code = readCookie(COOKIE_HIVE);
  return Boolean(code && code.startsWith('BSS1:'));
}

export function loadSavedConfig(): UserConfig {
  const def = createDefaultConfig();
  const code = readCookie(COOKIE_HIVE);
  if (code) {
    try {
      const decoded = decodeShareCode(code);
      def.hive = decoded.hive;
      def.presetId = decoded.presetId;
      def.weights = decoded.weights;
      def.pinnedIds = decoded.pinnedIds;
      def.bannedIds = decoded.bannedIds;
      def.maxSwaps = decoded.maxSwaps;
    } catch {
      // ignore corrupted cookie
    }
  }

  const rawPresets = readCookie(COOKIE_PRESETS);
  if (rawPresets) {
    try {
      const parsed = JSON.parse(rawPresets);
      if (Array.isArray(parsed)) {
        def.customPresets = parsed.filter(
          (p): p is WeightPreset =>
            p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.weights === 'object',
        );
      }
    } catch {
      // ignore
    }
  }
  return def;
}

export function saveConfigToCookie(config: UserConfig): string {
  const code = encodeShareCode(config);
  writeCookie(COOKIE_HIVE, code);
  if (config.customPresets.length > 0) {
    const compactPresets = config.customPresets.slice(0, 8).map((p) => ({
      id: p.id,
      name: p.name.slice(0, 28),
      description: (p.description || '').slice(0, 60),
      weights: p.weights,
    }));
    // Check actual URL-encoded length against browser's ~4KB cookie limit
    while (compactPresets.length > 0) {
      const encodedLen = encodeURIComponent(JSON.stringify(compactPresets)).length;
      if (encodedLen < 3800) {
        writeCookie(COOKIE_PRESETS, JSON.stringify(compactPresets));
        break;
      }
      compactPresets.pop();
    }
  } else {
    writeCookie(COOKIE_PRESETS, '', 0);
  }
  return code;
}

export function clearSavedCookies(): void {
  writeCookie(COOKIE_HIVE, '', 0);
  writeCookie(COOKIE_PRESETS, '', 0);
}
