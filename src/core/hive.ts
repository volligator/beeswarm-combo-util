import { COMBOS, type ComboDef } from '../data/combos';
import { BEE_BY_ID, MUTATION_BY_ID } from '../data/bees';
import type { StatKey } from '../data/stats';

export const HIVE_COLS = 5;
export const HIVE_MAX_ROWS = 10;
export const HIVE_MAX_SLOTS = 50;

export interface SlotData {
  beeId: number; // 0 = empty, 1..46 = bee
  gifted: boolean;
  mutationId: number; // 0 = none, 1..8 = mutation
  unlocked: boolean; // false = slot not yet bought/unlocked in player's hive
  confidence?: number; // transient CV confidence (0..1), stripped when saved
}

/**
 * Flat array of 50 slots indexed by `slotIndex(c, r) = (r - 1) * 5 + (c - 1)`
 * where c in 1..5 (left to right), r in 1..10 (bottom to top).
 */
export interface HiveState {
  slots: SlotData[]; // length 50
}

export interface ActiveComboPlacement {
  combo: ComboDef;
  cells: { c: number; r: number; idx: number }[];
}

export function slotIndex(c: number, r: number): number {
  return (r - 1) * HIVE_COLS + (c - 1);
}

export function indexToCR(idx: number): { c: number; r: number } {
  return { c: (idx % HIVE_COLS) + 1, r: Math.floor(idx / HIVE_COLS) + 1 };
}

/**
 * Exact Bee Swarm Simulator vertical half-hex coordinate:
 * Odd columns (1, 3, 5) sit LOWER; Even columns (2, 4) are shifted UP by half a hex.
 */
export function slotUp(c: number, r: number): number {
  return c % 2 === 0 ? r * 2 + 1 : r * 2;
}

export function upToRow(c: number, u: number): number | null {
  const adj = c % 2 === 0 ? u - 1 : u;
  if (adj % 2 !== 0) return null;
  const r = adj / 2;
  if (r < 1 || r > HIVE_MAX_ROWS) return null;
  return r;
}

export function createEmptyHive(unlockedRows = 5): HiveState {
  const slots: SlotData[] = new Array(HIVE_MAX_SLOTS);
  for (let r = 1; r <= HIVE_MAX_ROWS; r++) {
    for (let c = 1; c <= HIVE_COLS; c++) {
      slots[slotIndex(c, r)] = {
        beeId: 0,
        gifted: false,
        mutationId: 0,
        unlocked: r <= unlockedRows,
      };
    }
  }
  return { slots };
}

export function cloneHive(hive: HiveState): HiveState {
  return {
    slots: hive.slots.map((s) => ({
      beeId: s.beeId,
      gifted: s.gifted,
      mutationId: s.mutationId,
      unlocked: s.unlocked,
    })),
  };
}

export function countBees(hive: HiveState): number {
  let n = 0;
  for (const s of hive.slots) {
    if (s.beeId > 0) n++;
  }
  return n;
}

export function countUnlockedSlots(hive: HiveState): number {
  let n = 0;
  for (const s of hive.slots) {
    if (s.unlocked || s.beeId > 0) n++;
  }
  return n;
}

export function getActiveRowCount(hive: HiveState): number {
  let maxRow = 5;
  for (let r = 1; r <= HIVE_MAX_ROWS; r++) {
    for (let c = 1; c <= HIVE_COLS; c++) {
      const s = hive.slots[slotIndex(c, r)];
      if (s.unlocked || s.beeId > 0) {
        if (r > maxRow) maxRow = r;
      }
    }
  }
  return maxRow;
}

/**
 * Exact live-game active combo scanner:
 * Scans COMBOS in game order; each combo can activate at most once,
 * and no bee slot can participate in more than one combo.
 */
export function findActiveCombos(hive: HiveState): ActiveComboPlacement[] {
  const active: ActiveComboPlacement[] = [];
  const used = new Uint8Array(HIVE_MAX_SLOTS);

  for (let ci = 0; ci < COMBOS.length; ci++) {
    const combo = COMBOS[ci];
    const first = combo.slots[0];
    if (!first) continue;
    const firstC = first[1];
    const firstUp = slotUp(firstC, first[2]);

    let matched: { c: number; r: number; idx: number }[] | null = null;
    for (let c = 1; c <= HIVE_COLS && !matched; c++) {
      for (let r = 1; r <= HIVE_MAX_ROWS && !matched; r++) {
        const dc = c - firstC;
        const du = slotUp(c, r) - firstUp;
        let ok = true;
        const cells: { c: number; r: number; idx: number }[] = [];

        for (let si = 0; si < combo.slots.length; si++) {
          const req = combo.slots[si];
          const nc = req[1] + dc;
          if (nc < 1 || nc > HIVE_COLS) {
            ok = false;
            break;
          }
          const nu = slotUp(req[1], req[2]) + du;
          const nr = upToRow(nc, nu);
          if (nr === null) {
            ok = false;
            break;
          }
          const idx = slotIndex(nc, nr);
          if (used[idx]) {
            ok = false;
            break;
          }
          const placed = hive.slots[idx];
          if (
            placed.beeId !== req[0] ||
            (req[3] === 1 && !placed.gifted) ||
            (combo.mutId !== 0 && placed.mutationId !== combo.mutId)
          ) {
            ok = false;
            break;
          }
          cells.push({ c: nc, r: nr, idx });
        }

        if (ok) matched = cells;
      }
    }

    if (matched) {
      for (const cell of matched) used[cell.idx] = 1;
      active.push({ combo, cells: matched });
    }
  }

  return active;
}

export function aggregateActiveStats(placements: readonly ActiveComboPlacement[]): Partial<Record<StatKey, number>> {
  const totals: Partial<Record<StatKey, number>> = {};
  for (const p of placements) {
    for (const k in p.combo.stats) {
      const sk = k as StatKey;
      const v = p.combo.stats[sk];
      if (v !== undefined) {
        totals[sk] = Math.round(((totals[sk] || 0) + v) * 100) / 100;
      }
    }
  }
  return totals;
}

export function formatSlotLabel(slot: SlotData, c: number, r: number): string {
  if (slot.beeId === 0) return slot.unlocked ? `Empty (${c},${r})` : `Locked (${c},${r})`;
  const bee = BEE_BY_ID[slot.beeId];
  const mut = slot.mutationId ? MUTATION_BY_ID[slot.mutationId] : null;
  const parts: string[] = [];
  if (slot.gifted) parts.push('Gifted');
  parts.push(bee ? `${bee.name} Bee` : `Bee #${slot.beeId}`);
  if (mut) parts.push(`[${mut.name}]`);
  return parts.join(' ');
}

/**
 * Generates all valid board anchor placements for a combo within the unlocked cells of a hive.
 */
export interface ValidPlacement {
  comboIdx: number;
  cells: readonly number[]; // slot indices in same order as combo.slots
  mask: bigint; // 50-bit bitmask
}

export function generateValidPlacements(
  combo: ComboDef,
  unlockedMask: bigint,
): ValidPlacement[] {
  const first = combo.slots[0];
  if (!first) return [];
  const firstC = first[1];
  const firstUp = slotUp(firstC, first[2]);
  const out: ValidPlacement[] = [];

  for (let c = 1; c <= HIVE_COLS; c++) {
    for (let r = 1; r <= HIVE_MAX_ROWS; r++) {
      const dc = c - firstC;
      const du = slotUp(c, r) - firstUp;
      let ok = true;
      let mask = 0n;
      const cells: number[] = [];

      for (let si = 0; si < combo.slots.length; si++) {
        const req = combo.slots[si];
        const nc = req[1] + dc;
        if (nc < 1 || nc > HIVE_COLS) {
          ok = false;
          break;
        }
        const nu = slotUp(req[1], req[2]) + du;
        const nr = upToRow(nc, nu);
        if (nr === null) {
          ok = false;
          break;
        }
        const idx = slotIndex(nc, nr);
        const bit = 1n << BigInt(idx);
        if ((unlockedMask & bit) === 0n) {
          ok = false;
          break;
        }
        mask |= bit;
        cells.push(idx);
      }

      if (ok) {
        out.push({ comboIdx: combo.idx, cells, mask });
      }
    }
  }

  return out;
}
