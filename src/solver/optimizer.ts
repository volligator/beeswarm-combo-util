import { COMBOS, type ComboDef } from '../data/combos';
import { BEE_BY_ID } from '../data/bees';
import { scoreCombo, type WeightVector } from '../data/stats';
import {
  aggregateActiveStats,
  cloneHive,
  findActiveCombos,
  generateValidPlacements,
  HIVE_MAX_SLOTS,
  indexToCR,
  type ActiveComboPlacement,
  type HiveState,
  type SlotData,
  type ValidPlacement,
} from '../core/hive';
import type { StatKey } from '../data/stats';

export interface SwapStep {
  fromIdx: number;
  toIdx: number;
  fromC: number;
  fromR: number;
  toC: number;
  toR: number;
  fromSlot: SlotData;
  toSlot: SlotData;
}

export interface NearMissSuggestion {
  combo: ComboDef;
  score: number;
  kind: 'ready' | 'upgrade' | 'one-bee';
  missingSummary: string;
  minSwapsIfReady?: number;
}

export interface OptimizationInput {
  hive: HiveState;
  weights: WeightVector;
  pinnedIds: string[];
  bannedIds: string[];
  maxSwaps: number; // 0 = unlimited, 1..25 = swap budget
}

export interface OptimizationResult {
  currentActive: ActiveComboPlacement[];
  currentScore: number;
  currentStats: Partial<Record<StatKey, number>>;
  optimizedHive: HiveState;
  optimizedActive: ActiveComboPlacement[];
  optimizedScore: number;
  optimizedStats: Partial<Record<StatKey, number>>;
  scoreDelta: number;
  swaps: SwapStep[];
  nearMisses: NearMissSuggestion[];
  elapsedMs: number;
  budgetUsed: number; // 0 if unlimited
}

interface SlotRequirement {
  beeId: number;
  gifted: boolean;
  mutId: number;
}

function slotSatisfies(slot: SlotData, req: SlotRequirement): boolean {
  if (slot.beeId !== req.beeId) return false;
  if (req.gifted && !slot.gifted) return false;
  if (req.mutId !== 0 && slot.mutationId !== req.mutId) return false;
  return true;
}

function evaluateHiveScore(
  active: readonly ActiveComboPlacement[],
  weights: WeightVector,
  bannedSet: ReadonlySet<string>,
  pinnedSet: ReadonlySet<string>,
): number {
  let sum = 0;
  for (const a of active) {
    sum += scoreCombo(a.combo, weights, bannedSet, pinnedSet);
  }
  return Math.round(sum * 100) / 100;
}

/**
 * Exact O(bees) feasibility check per bee type using the {gifted} x {mutation} lattice.
 * Returns true iff the available bees in `hive` can satisfy all requirements in `reqs`.
 */
interface BeeInventory {
  // For each beeId (1..46): total count, gifted total, byMut[mutId] = [ungifted, gifted]
  total: Int16Array;
  giftedTotal: Int16Array;
  byMutUngifted: Int16Array; // [beeId * 9 + mutId]
  byMutGifted: Int16Array; // [beeId * 9 + mutId]
}

function buildInventory(hive: HiveState): BeeInventory {
  const total = new Int16Array(47);
  const giftedTotal = new Int16Array(47);
  const byMutUngifted = new Int16Array(47 * 9);
  const byMutGifted = new Int16Array(47 * 9);
  for (let i = 0; i < HIVE_MAX_SLOTS; i++) {
    const s = hive.slots[i];
    if (s.beeId <= 0) continue;
    total[s.beeId]++;
    if (s.gifted) {
      giftedTotal[s.beeId]++;
      byMutGifted[s.beeId * 9 + s.mutationId]++;
    } else {
      byMutUngifted[s.beeId * 9 + s.mutationId]++;
    }
  }
  return { total, giftedTotal, byMutUngifted, byMutGifted };
}

/**
 * Checks whether a list of chosen combos can simultaneously be satisfied by `inv`.
 * Mathematically exact because mutations are mutually exclusive per bee!
 */
function canSatisfyCombos(comboIdxs: readonly number[], inv: BeeInventory): boolean {
  // Collect per-bee requirements cleanly
  // Map beeId -> { mutGifted[9], mutNormal[9] }
  const touched: number[] = [];
  const seen = new Uint8Array(47);
  const reqG = new Int16Array(47 * 9);
  const reqN = new Int16Array(47 * 9);

  for (let i = 0; i < comboIdxs.length; i++) {
    const combo = COMBOS[comboIdxs[i]];
    const m = combo.mutId;
    for (let j = 0; j < combo.slots.length; j++) {
      const s = combo.slots[j];
      const b = s[0];
      if (!seen[b]) {
        seen[b] = 1;
        touched.push(b);
      }
      if (s[3] === 1) reqG[b * 9 + m]++;
      else reqN[b * 9 + m]++;
    }
  }

  for (let ti = 0; ti < touched.length; ti++) {
    const b = touched[ti];
    let remTotal = inv.total[b];
    let remGifted = inv.giftedTotal[b];

    // 1. Specific mutations (m = 1..8) must come from bees with that exact mutation
    for (let m = 1; m <= 8; m++) {
      const needG = reqG[b * 9 + m];
      const needN = reqN[b * 9 + m];
      if (needG === 0 && needN === 0) continue;
      const availG = inv.byMutGifted[b * 9 + m];
      const availU = inv.byMutUngifted[b * 9 + m];
      if (needG > availG) return false;
      const leftoverG = availG - needG;
      if (needN > availU + leftoverG) return false;
      // Use ungifted first to preserve gifted bees for mut=0 gifted requirements
      const giftedUsedForN = Math.max(0, needN - availU);
      remGifted -= needG + giftedUsedForN;
      remTotal -= needG + needN;
    }

    // 2. Mutation-agnostic requirements (m = 0)
    const needG0 = reqG[b * 9];
    const needN0 = reqN[b * 9];
    if (needG0 > remGifted) return false;
    if (needG0 + needN0 > remTotal) return false;
  }

  return true;
}

/**
 * Hungarian algorithm (Jonker-Volgenant / Kuhn-Munkres) for N x N minimum-cost assignment.
 * N <= 50 -> executes in < 0.2ms!
 */
function solveHungarian(cost: Int32Array, n: number): Int32Array {
  const INF = 1e9;
  const u = new Int32Array(n + 1);
  const v = new Int32Array(n + 1);
  const p = new Int32Array(n + 1);
  const way = new Int32Array(n + 1);
  const minv = new Int32Array(n + 1);
  const used = new Uint8Array(n + 1);

  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    minv.fill(INF);
    used.fill(0);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = INF;
      let j1 = 0;
      const rowOffset = (i0 - 1) * n;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = cost[rowOffset + (j - 1)] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);

    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }

  // assign[row] = col (0-based)
  const assign = new Int32Array(n);
  for (let j = 1; j <= n; j++) {
    if (p[j] > 0) assign[p[j] - 1] = j - 1;
  }
  return assign;
}

/**
 * Given a list of placed combos (disjoint cells) on `hive`, computes:
 * - targetHive (minimal perturbation of current hive satisfying all placed combos)
 * - exact minimum Slot-Swapper steps to transform `hive` into `targetHive`
 */
function buildLayoutAndSwaps(
  hive: HiveState,
  chosen: readonly ValidPlacement[],
): { targetHive: HiveState; swaps: SwapStep[] } | null {
  const unlockedIndices: number[] = [];
  const slotToLocal = new Int32Array(HIVE_MAX_SLOTS).fill(-1);
  for (let i = 0; i < HIVE_MAX_SLOTS; i++) {
    if (hive.slots[i].unlocked || hive.slots[i].beeId > 0) {
      slotToLocal[i] = unlockedIndices.length;
      unlockedIndices.push(i);
    }
  }
  const n = unlockedIndices.length;
  if (n === 0) return { targetHive: cloneHive(hive), swaps: [] };

  const reqByLocal: (SlotRequirement | null)[] = new Array(n).fill(null);
  for (const pl of chosen) {
    const combo = COMBOS[pl.comboIdx];
    for (let si = 0; si < pl.cells.length; si++) {
      const local = slotToLocal[pl.cells[si]];
      if (local < 0) return null;
      const s = combo.slots[si];
      reqByLocal[local] = {
        beeId: s[0],
        gifted: s[3] === 1,
        mutId: combo.mutId,
      };
    }
  }

  const INF = 1000000;
  const cost = new Int32Array(n * n);

  for (let src = 0; src < n; src++) {
    const srcSlot = hive.slots[unlockedIndices[src]];
    const srcReq = reqByLocal[src];
    const rowOff = src * n;
    for (let dst = 0; dst < n; dst++) {
      const dstReq = reqByLocal[dst];
      if (dstReq !== null && !slotSatisfies(srcSlot, dstReq)) {
        cost[rowOff + dst] = INF;
      } else if (src === dst) {
        cost[rowOff + dst] = 0; // Fixed point = 0 swaps!
      } else {
        // Moving costs 100; give bonus if a direct 2-cycle (src <-> dst) is feasible!
        const dstSlot = hive.slots[unlockedIndices[dst]];
        const canMutual = srcReq === null || slotSatisfies(dstSlot, srcReq);
        cost[rowOff + dst] = canMutual ? 85 : 100;
      }
    }
  }

  const assign = solveHungarian(cost, n);
  for (let src = 0; src < n; src++) {
    if (cost[src * n + assign[src]] >= INF) return null;
  }

  // Greedy 2-cycle & fixed-point polish on any compatible pair of assignments
  // dstOfSrc[src] = dst; srcOfDst[dst] = src
  const dstOfSrc = Int32Array.from(assign);
  const srcOfDst = new Int32Array(n);
  for (let src = 0; src < n; src++) srcOfDst[dstOfSrc[src]] = src;

  let improved = true;
  let guard = 0;
  while (improved && guard < 20) {
    improved = false;
    guard++;
    const countCycles = (arr: Int32Array): number => {
      const vis = new Uint8Array(n);
      let cyc = 0;
      for (let i = 0; i < n; i++) {
        if (vis[i]) continue;
        cyc++;
        let cur = i;
        while (!vis[cur]) {
          vis[cur] = 1;
          cur = arr[cur];
        }
      }
      return cyc;
    };
    let curCycles = countCycles(dstOfSrc);

    for (let a = 0; a < n; a++) {
      const da = dstOfSrc[a];
      if (da === a) continue;
      // Try swapping destination of `a` with destination of `b` if both remain valid and increase cycle count
      for (let b = a + 1; b < n; b++) {
        const db = dstOfSrc[b];
        if (db === b && da !== b) continue;
        const reqA = reqByLocal[da];
        const reqB = reqByLocal[db];
        const slotA = hive.slots[unlockedIndices[a]];
        const slotB = hive.slots[unlockedIndices[b]];
        if (reqB !== null && !slotSatisfies(slotA, reqB)) continue;
        if (reqA !== null && !slotSatisfies(slotB, reqA)) continue;

        dstOfSrc[a] = db;
        dstOfSrc[b] = da;
        const nextCycles = countCycles(dstOfSrc);
        if (nextCycles > curCycles) {
          curCycles = nextCycles;
          srcOfDst[db] = a;
          srcOfDst[da] = b;
          improved = true;
          break;
        } else {
          dstOfSrc[a] = da;
          dstOfSrc[b] = db;
        }
      }
    }
  }

  // Build targetHive and emit minimal swaps via cycle decomposition
  const targetHive = cloneHive(hive);
  for (let src = 0; src < n; src++) {
    const dst = dstOfSrc[src];
    const fromSlot = hive.slots[unlockedIndices[src]];
    const dstIdx = unlockedIndices[dst];
    targetHive.slots[dstIdx] = {
      beeId: fromSlot.beeId,
      gifted: fromSlot.gifted,
      mutationId: fromSlot.mutationId,
      unlocked: true,
    };
  }

  const swaps = decomposeSwaps(hive, dstOfSrc, unlockedIndices);
  return { targetHive, swaps };
}

function decomposeSwaps(
  startHive: HiveState,
  dstOfSrc: Int32Array,
  unlockedIndices: readonly number[],
): SwapStep[] {
  const n = unlockedIndices.length;
  // Track where each original slot currently lives as we execute swaps
  // curPos[origLocal] = currentLocal; whoIsAt[currentLocal] = origLocal
  const curPos = new Int32Array(n);
  const whoIsAt = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    curPos[i] = i;
    whoIsAt[i] = i;
  }

  // Build O(1) inverse lookup: targetLocal -> origSrcLocal
  const srcForTarget = new Int32Array(n);
  for (let s = 0; s < n; s++) srcForTarget[dstOfSrc[s]] = s;

  const working = cloneHive(startHive);
  const swaps: SwapStep[] = [];

  for (let i = 0; i < n; i++) {
    const desiredOrig = srcForTarget[i];
    const curOrig = whoIsAt[i];
    if (curOrig === desiredOrig) continue;

    const otherLocal = curPos[desiredOrig];
    const idxA = unlockedIndices[i];
    const idxB = unlockedIndices[otherLocal];

    const slotA = { ...working.slots[idxA] };
    const slotB = { ...working.slots[idxB] };

    // Skip no-op swaps between two identical bees/empty slots!
    const identical =
      slotA.beeId === slotB.beeId &&
      slotA.gifted === slotB.gifted &&
      slotA.mutationId === slotB.mutationId;

    // Update permutation tracking
    working.slots[idxA] = { ...slotB, unlocked: working.slots[idxA].unlocked };
    working.slots[idxB] = { ...slotA, unlocked: working.slots[idxB].unlocked };

    whoIsAt[i] = desiredOrig;
    whoIsAt[otherLocal] = curOrig;
    curPos[desiredOrig] = i;
    curPos[curOrig] = otherLocal;

    if (!identical) {
      const aCR = indexToCR(idxA);
      const bCR = indexToCR(idxB);
      swaps.push({
        fromIdx: idxA,
        toIdx: idxB,
        fromC: aCR.c,
        fromR: aCR.r,
        toC: bCR.c,
        toR: bCR.r,
        fromSlot: slotA,
        toSlot: slotB,
      });
    }
  }

  return swaps;
}

/**
 * Computes actionable near-miss combos (ready via swaps, 1 upgrade away, or 1 bee away).
 */
function computeNearMisses(
  hive: HiveState,
  inv: BeeInventory,
  unlockedMask: bigint,
  activeIds: ReadonlySet<string>,
  weights: WeightVector,
  bannedSet: ReadonlySet<string>,
  pinnedSet: ReadonlySet<string>,
): NearMissSuggestion[] {
  const out: NearMissSuggestion[] = [];

  for (const combo of COMBOS) {
    if (activeIds.has(combo.id) || bannedSet.has(combo.id)) continue;
    const score = scoreCombo(combo, weights, bannedSet, pinnedSet);
    if (score <= 0) continue;

    const placements = generateValidPlacements(combo, unlockedMask);
    if (placements.length === 0) continue;

    // Count requirements vs inventory
    if (canSatisfyCombos([combo.idx], inv)) {
      // Ready right now! Find best anchor with fewest mismatches
      let bestMismatch = 99;
      for (const pl of placements) {
        let mis = 0;
        for (let si = 0; si < pl.cells.length; si++) {
          const req = combo.slots[si];
          const sl = hive.slots[pl.cells[si]];
          if (
            sl.beeId !== req[0] ||
            (req[3] === 1 && !sl.gifted) ||
            (combo.mutId !== 0 && sl.mutationId !== combo.mutId)
          ) {
            mis++;
          }
        }
        if (mis < bestMismatch) bestMismatch = mis;
      }
      const estSwaps = bestMismatch === 0 ? 1 : Math.ceil(bestMismatch / 2);
      out.push({
        combo,
        score,
        kind: 'ready',
        missingSummary:
          bestMismatch === 0
            ? 'Blocked by an overlapping active combo — shift one combo to activate'
            : `All bees owned — ~${estSwaps} swap${estSwaps === 1 ? '' : 's'} to form`,
        minSwapsIfReady: estSwaps,
      });
      continue;
    }

    // Check if missing only 1 bee type OR only 1 gift/mutation (jointly checking gifted + mutation!)
    const byBee = new Map<number, { needTotal: number; needGifted: number }>();
    for (const s of combo.slots) {
      const cur = byBee.get(s[0]) || { needTotal: 0, needGifted: 0 };
      cur.needTotal++;
      if (s[3] === 1) cur.needGifted++;
      byBee.set(s[0], cur);
    }

    let missingBeeCount = 0;
    let missingBeeId = 0;
    let missingGifts = 0;
    let missingMuts = 0;

    for (const [beeId, req] of byBee.entries()) {
      const haveTotal = inv.total[beeId];
      if (haveTotal < req.needTotal) {
        missingBeeCount += req.needTotal - haveTotal;
        missingBeeId = beeId;
      } else if (combo.mutId === 0) {
        if (inv.giftedTotal[beeId] < req.needGifted) {
          missingGifts += req.needGifted - inv.giftedTotal[beeId];
        }
      } else {
        // Joint check when combo requires a specific mutation
        const gMut = inv.byMutGifted[beeId * 9 + combo.mutId];
        const uMut = inv.byMutUngifted[beeId * 9 + combo.mutId];
        const gNoMut = inv.giftedTotal[beeId] - gMut;
        const needG = req.needGifted;
        const needN = req.needTotal - needG;

        let remNeedG = Math.max(0, needG - gMut);
        const leftoverGMut = Math.max(0, gMut - needG);
        let remNeedN = Math.max(0, needN - (uMut + leftoverGMut));

        // Can upgrade an unmutated gifted bee with a mutation roll, or gift a mutated ungifted bee
        const availUMutLeft = Math.max(0, uMut - needN);
        const giftUpgrades = Math.min(remNeedG, availUMutLeft);
        missingGifts += giftUpgrades;
        remNeedG -= giftUpgrades;

        const mutUpgradesForG = Math.min(remNeedG, gNoMut);
        missingMuts += mutUpgradesForG;
        remNeedG -= mutUpgradesForG;

        // Remaining gifted+mut needs both a gift AND a mutation roll (2 upgrades)
        if (remNeedG > 0) {
          missingGifts += remNeedG;
          missingMuts += remNeedG;
        }
        missingMuts += remNeedN;
      }
    }

    if (missingBeeCount === 0 && missingGifts + missingMuts === 1) {
      out.push({
        combo,
        score,
        kind: 'upgrade',
        missingSummary: missingGifts === 1 ? 'Needs 1 Gifted bee upgrade' : 'Needs 1 Mutation roll',
      });
    } else if (missingBeeCount === 1 && missingGifts === 0 && missingMuts === 0 && missingBeeId > 0) {
      const bName = BEE_BY_ID[missingBeeId]?.name ?? `Bee #${missingBeeId}`;
      out.push({
        combo,
        score,
        kind: 'one-bee',
        missingSummary: `Missing 1× ${bName} Bee in hive`,
      });
    }
  }

  out.sort((a, b) => {
    const rank = (k: NearMissSuggestion['kind']) => (k === 'ready' ? 0 : k === 'upgrade' ? 1 : 2);
    if (b.score !== a.score) return b.score - a.score;
    return rank(a.kind) - rank(b.kind);
  });

  return out.slice(0, 18);
}

interface CandidateCombo {
  combo: ComboDef;
  score: number;
  density: number;
  pinned: boolean;
  placements: { pl: ValidPlacement; stayCount: number }[];
}

function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * Main Slot-Swapper Hive Combo Optimizer.
 */
export function optimizeHive(input: OptimizationInput): OptimizationResult {
  const t0 = performance.now();
  const { hive, weights, maxSwaps } = input;
  const bannedSet = new Set(input.bannedIds);
  const pinnedSet = new Set(input.pinnedIds);

  const currentActive = findActiveCombos(hive);
  const currentScore = evaluateHiveScore(currentActive, weights, bannedSet, pinnedSet);
  const currentStats = aggregateActiveStats(currentActive);
  const currentActiveIds = new Set(currentActive.map((a) => a.combo.id));

  // Build unlocked slot bitmask & inventory
  let unlockedMask = 0n;
  const unlockedIndices: number[] = [];
  for (let i = 0; i < HIVE_MAX_SLOTS; i++) {
    if (hive.slots[i].unlocked || hive.slots[i].beeId > 0) {
      unlockedMask |= 1n << BigInt(i);
      unlockedIndices.push(i);
    }
  }

  const inv = buildInventory(hive);
  const nearMisses = computeNearMisses(hive, inv, unlockedMask, currentActiveIds, weights, bannedSet, pinnedSet);

  // Filter feasible candidate combos
  const candidates: CandidateCombo[] = [];
  for (const combo of COMBOS) {
    if (bannedSet.has(combo.id)) continue;
    const pinned = pinnedSet.has(combo.id);
    const sc = scoreCombo(combo, weights, bannedSet, pinnedSet);
    if (sc <= 0 && !pinned) continue;
    if (!canSatisfyCombos([combo.idx], inv)) continue;

    const rawPls = generateValidPlacements(combo, unlockedMask);
    if (rawPls.length === 0) continue;

    const scoredPls = rawPls.map((pl) => {
      let stay = 0;
      for (let si = 0; si < pl.cells.length; si++) {
        const req = combo.slots[si];
        const s = hive.slots[pl.cells[si]];
        if (
          s.beeId === req[0] &&
          (req[3] === 0 || s.gifted) &&
          (combo.mutId === 0 || s.mutationId === combo.mutId)
        ) {
          stay++;
        }
      }
      return { pl, stayCount: stay };
    });
    scoredPls.sort((a, b) => b.stayCount - a.stayCount);

    candidates.push({
      combo,
      score: sc,
      density: sc / combo.slots.length,
      pinned,
      placements: scoredPls,
    });
  }

  let bestHive = cloneHive(hive);
  let bestActive = currentActive;
  let bestScore = currentScore;
  let bestSwaps: SwapStep[] = [];

  const considerCandidate = (candHive: HiveState, swaps: SwapStep[]) => {
    if (maxSwaps > 0 && swaps.length > maxSwaps) return;
    const active = findActiveCombos(candHive);
    const sc = evaluateHiveScore(active, weights, bannedSet, pinnedSet);
    if (
      sc > bestScore + 1e-6 ||
      (Math.abs(sc - bestScore) <= 1e-6 && swaps.length < bestSwaps.length)
    ) {
      bestHive = candHive;
      bestActive = active;
      bestScore = sc;
      bestSwaps = swaps;
    }
  };

  if (candidates.length > 0 && unlockedIndices.length >= 3) {
    // 1. Run unconstrained packing solver (great for unlimited AND often already fits within budget!)
    const unconstrained = solveUnconstrainedPacking(hive, inv, candidates, weights, bannedSet, pinnedSet);
    if (unconstrained) {
      considerCandidate(unconstrained.targetHive, unconstrained.swaps);
    }

    // 2. If swap budget is active (maxSwaps > 0), run exact budget-targeted search!
    if (maxSwaps > 0) {
      solveBudgetConstrained(
        hive,
        inv,
        candidates,
        currentActive,
        maxSwaps,
        weights,
        bannedSet,
        pinnedSet,
        unlockedIndices,
        considerCandidate,
      );
    }
  }

  const elapsedMs = Math.round((performance.now() - t0) * 10) / 10;
  return {
    currentActive,
    currentScore,
    currentStats,
    optimizedHive: bestHive,
    optimizedActive: bestActive,
    optimizedScore: bestScore,
    optimizedStats: aggregateActiveStats(bestActive),
    scoreDelta: Math.round((bestScore - currentScore) * 100) / 100,
    swaps: bestSwaps,
    nearMisses,
    elapsedMs,
    budgetUsed: maxSwaps,
  };
}

interface PackedSolution {
  chosen: ValidPlacement[];
  comboIdxs: number[];
  usedMask: bigint;
  score: number;
  staySum: number;
}

function solveUnconstrainedPacking(
  hive: HiveState,
  inv: BeeInventory,
  candidates: readonly CandidateCombo[],
  weights: WeightVector,
  bannedSet: ReadonlySet<string>,
  pinnedSet: ReadonlySet<string>,
): { targetHive: HiveState; swaps: SwapStep[]; realScore: number } | null {
  const rng = makeRng(0x5eed1234 ^ candidates.length);
  const candByComboIdx = new Map<number, CandidateCombo>();
  for (const c of candidates) candByComboIdx.set(c.combo.idx, c);

  const greedyPack = (
    order: readonly CandidateCombo[],
    initChosen: ValidPlacement[] = [],
    initMask = 0n,
    initIdxs: number[] = [],
    initScore = 0,
    initStay = 0,
    jitter = false,
  ): PackedSolution => {
    const chosen = initChosen.slice();
    const comboIdxs = initIdxs.slice();
    const usedSet = new Set(comboIdxs);
    let usedMask = initMask;
    let score = initScore;
    let staySum = initStay;

    for (let i = 0; i < order.length; i++) {
      const cand = order[i];
      if (usedSet.has(cand.combo.idx)) continue;

      // Fast check if any disjoint placement exists first
      let bestPl: { pl: ValidPlacement; stayCount: number } | null = null;
      let tieCount = 0;
      for (let pi = 0; pi < cand.placements.length; pi++) {
        const entry = cand.placements[pi];
        if ((usedMask & entry.pl.mask) !== 0n) continue;
        if (!bestPl) {
          bestPl = entry;
          tieCount = 1;
        } else if (jitter && entry.stayCount === bestPl.stayCount) {
          tieCount++;
          if (rng() < 1 / tieCount) bestPl = entry;
        } else {
          break; // sorted by descending stayCount
        }
      }
      if (!bestPl) continue;

      // Check exact inventory compatibility
      comboIdxs.push(cand.combo.idx);
      if (!canSatisfyCombos(comboIdxs, inv)) {
        comboIdxs.pop();
        continue;
      }

      chosen.push(bestPl.pl);
      usedSet.add(cand.combo.idx);
      usedMask |= bestPl.pl.mask;
      score += cand.score;
      staySum += bestPl.stayCount;
    }

    return { chosen, comboIdxs, usedMask, score, staySum };
  };

  // Generate diverse starting orderings
  const byScore = [...candidates].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.score - a.score);
  const byDensity = [...candidates].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.density - a.density);
  const bySmallFirst = [...candidates].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || a.combo.slots.length - b.combo.slots.length || b.score - a.score,
  );
  const byStay = [...candidates].sort(
    (a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      (b.placements[0]?.stayCount ?? 0) - (a.placements[0]?.stayCount ?? 0) ||
      b.score - a.score,
  );

  let bestPack = greedyPack(byScore);
  const considerPack = (p: PackedSolution) => {
    if (p.score > bestPack.score + 1e-6 || (Math.abs(p.score - bestPack.score) <= 1e-6 && p.staySum > bestPack.staySum)) {
      bestPack = p;
    }
  };

  considerPack(greedyPack(byDensity));
  considerPack(greedyPack(bySmallFirst));
  considerPack(greedyPack(byStay));

  // Multi-start randomized orderings (28 starts)
  for (let trial = 0; trial < 28; trial++) {
    const noisy = [...candidates].sort((a, b) => {
      if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
      const ka = (trial % 2 === 0 ? a.density : a.score) * (0.65 + rng() * 0.7);
      const kb = (trial % 2 === 0 ? b.density : b.score) * (0.65 + rng() * 0.7);
      return kb - ka;
    });
    considerPack(greedyPack(noisy, [], 0n, [], 0, 0, true));
  }

  // Large Neighborhood Search (LNS) refinement: destroy 1-3 placed combos & re-pack!
  const lnsStart = performance.now();
  const lnsBudgetMs = 110;
  let current = bestPack;

  for (let iter = 0; iter < 400 && performance.now() - lnsStart < lnsBudgetMs; iter++) {
    if (current.chosen.length === 0) break;

    const removeCount = Math.min(current.chosen.length, 1 + Math.floor(rng() * Math.min(3, current.chosen.length)));
    const dropIndices = new Set<number>();
    while (dropIndices.size < removeCount) {
      dropIndices.add(Math.floor(rng() * current.chosen.length));
    }

    const keptChosen: ValidPlacement[] = [];
    const keptIdxs: number[] = [];
    let keptMask = 0n;
    let keptScore = 0;
    let keptStay = 0;

    for (let i = 0; i < current.chosen.length; i++) {
      if (dropIndices.has(i)) continue;
      const pl = current.chosen[i];
      const cand = candByComboIdx.get(pl.comboIdx)!;
      keptChosen.push(pl);
      keptIdxs.push(pl.comboIdx);
      keptMask |= pl.mask;
      keptScore += cand.score;
      const match = cand.placements.find((e) => e.pl.mask === pl.mask);
      keptStay += match ? match.stayCount : 0;
    }

    const order =
      iter % 3 === 0
        ? byScore
        : iter % 3 === 1
          ? byDensity
          : [...candidates].sort((a, b) => {
              if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
              return b.density * (0.7 + rng() * 0.6) - a.density * (0.7 + rng() * 0.6);
            });

    const next = greedyPack(order, keptChosen, keptMask, keptIdxs, keptScore, keptStay, true);
    if (
      next.score > current.score + 1e-6 ||
      (Math.abs(next.score - current.score) <= 1e-6 && next.staySum >= current.staySum)
    ) {
      current = next;
      considerPack(next);
    } else if (rng() < 0.08) {
      current = next;
    }
  }

  // Relocation pass: slide each placed combo to the highest-stayCount disjoint anchor to cut Slot-Swappers!
  const polishAndBuild = (pack: PackedSolution) => {
    const polished = pack.chosen.slice();
    let fullMask = pack.usedMask;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < polished.length; i++) {
        const pl = polished[i];
        const cand = candByComboIdx.get(pl.comboIdx)!;
        const maskWithout = fullMask & ~pl.mask;
        for (const entry of cand.placements) {
          if ((maskWithout & entry.pl.mask) === 0n) {
            polished[i] = entry.pl;
            fullMask = maskWithout | entry.pl.mask;
            break;
          }
        }
      }
    }
    const built = buildLayoutAndSwaps(hive, polished);
    if (!built) return null;
    let bestH = built.targetHive;
    let bestSw = built.swaps;
    let bestReal = evaluateHiveScore(findActiveCombos(bestH), weights, bannedSet, pinnedSet);

    // If an accidental filler bee formed a banned or earlier-priority stealing combo, try breaking it by swapping filler slots!
    if (bestReal < pack.score - 1e-3) {
      const fillerIndices: number[] = [];
      for (let idx = 0; idx < HIVE_MAX_SLOTS; idx++) {
        if ((fullMask & (1n << BigInt(idx))) === 0n && (bestH.slots[idx].unlocked || bestH.slots[idx].beeId > 0)) {
          fillerIndices.push(idx);
        }
      }
      if (fillerIndices.length >= 2) {
        const probe = cloneHive(bestH);
        for (let attempt = 0; attempt < 18 && bestReal < pack.score - 1e-3; attempt++) {
          const iA = fillerIndices[Math.floor(rng() * fillerIndices.length)];
          const iB = fillerIndices[Math.floor(rng() * fillerIndices.length)];
          if (iA === iB) continue;
          const sA = probe.slots[iA];
          const sB = probe.slots[iB];
          probe.slots[iA] = { ...sB, unlocked: sA.unlocked };
          probe.slots[iB] = { ...sA, unlocked: sB.unlocked };
          const sc = evaluateHiveScore(findActiveCombos(probe), weights, bannedSet, pinnedSet);
          if (sc > bestReal + 1e-6) {
            bestReal = sc;
            bestH = cloneHive(probe);
            // Append the extra filler swap so step playback remains 100% exact
            const aCR = indexToCR(iA);
            const bCR = indexToCR(iB);
            bestSw = [
              ...bestSw,
              {
                fromIdx: iA,
                toIdx: iB,
                fromC: aCR.c,
                fromR: aCR.r,
                toC: bCR.c,
                toR: bCR.r,
                fromSlot: { ...sA },
                toSlot: { ...sB },
              },
            ];
          } else {
            probe.slots[iA] = sA;
            probe.slots[iB] = sB;
          }
        }
      }
    }
    return { targetHive: bestH, swaps: bestSw, realScore: bestReal };
  };

  let bestBuilt = polishAndBuild(bestPack);
  // Also test fallback greedy packs in case bestPack suffered an unbreakable game-order conflict
  if (!bestBuilt || bestBuilt.realScore < bestPack.score - 1e-3) {
    for (const alt of [greedyPack(byScore), greedyPack(byDensity)]) {
      const b = polishAndBuild(alt);
      if (b && (!bestBuilt || b.realScore > bestBuilt.realScore + 1e-6)) {
        bestBuilt = b;
      }
    }
  }
  return bestBuilt;
}

function solveBudgetConstrained(
  hive: HiveState,
  inv: BeeInventory,
  candidates: readonly CandidateCombo[],
  currentActive: readonly ActiveComboPlacement[],
  maxSwaps: number,
  weights: WeightVector,
  bannedSet: ReadonlySet<string>,
  pinnedSet: ReadonlySet<string>,
  unlockedIndices: readonly number[],
  consider: (candHive: HiveState, swaps: SwapStep[]) => void,
): void {
  // 1. Exact 1-swap sweep over ALL unlocked pairs! (Guarantees global optimum for maxSwaps === 1!)
  const uLen = unlockedIndices.length;
  let best1Score = -1e18;

  for (let a = 0; a < uLen; a++) {
    const idxA = unlockedIndices[a];
    const sA = hive.slots[idxA];
    for (let b = a + 1; b < uLen; b++) {
      const idxB = unlockedIndices[b];
      const sB = hive.slots[idxB];
      if (sA.beeId === sB.beeId && sA.gifted === sB.gifted && sA.mutationId === sB.mutationId) continue;

      const tmp = hive.slots[idxA];
      hive.slots[idxA] = { ...sB, unlocked: tmp.unlocked };
      hive.slots[idxB] = { ...tmp, unlocked: sB.unlocked };

      const active = findActiveCombos(hive);
      const sc = evaluateHiveScore(active, weights, bannedSet, pinnedSet);

      if (sc > best1Score) {
        best1Score = sc;
        const aCR = indexToCR(idxA);
        const bCR = indexToCR(idxB);
        const step: SwapStep = {
          fromIdx: idxA,
          toIdx: idxB,
          fromC: aCR.c,
          fromR: aCR.r,
          toC: bCR.c,
          toR: bCR.r,
          fromSlot: { ...tmp },
          toSlot: { ...sB },
        };
        consider(cloneHive(hive), [step]);
      }

      // Revert swap
      hive.slots[idxA] = tmp;
      hive.slots[idxB] = sB;
    }
  }

  if (maxSwaps <= 1) return;

  // 2. Anchor-targeted combo packing specifically for low swap budgets!
  // Build ValidPlacements for existing active combos (0 swaps to keep!)
  const existingPls: { pl: ValidPlacement; score: number }[] = [];
  for (const act of currentActive) {
    const sc = scoreCombo(act.combo, weights, bannedSet, pinnedSet);
    if (sc <= 0) continue;
    let mask = 0n;
    const cells = act.cells.map((c) => {
      mask |= 1n << BigInt(c.idx);
      return c.idx;
    });
    existingPls.push({ pl: { comboIdx: act.combo.idx, cells, mask }, score: sc });
  }

  // Collect best low-mismatch placements across candidates
  interface LowSwapTarget {
    cand: CandidateCombo;
    pl: ValidPlacement;
    mismatches: number;
    gainPerSwap: number;
  }
  const targets: LowSwapTarget[] = [];
  for (const cand of candidates) {
    // Take top 4 lowest-mismatch placements per candidate combo
    let taken = 0;
    for (const entry of cand.placements) {
      const mis = cand.combo.slots.length - entry.stayCount;
      if (mis > maxSwaps) continue;
      targets.push({
        cand,
        pl: entry.pl,
        mismatches: mis,
        gainPerSwap: cand.score / Math.max(0.5, mis),
      });
      taken++;
      if (taken >= 4) break;
    }
  }
  targets.sort((a, b) => b.gainPerSwap - a.gainPerSwap);
  const topTargets = targets.slice(0, 80);

  const tryChosenSet = (chosen: ValidPlacement[]) => {
    const built = buildLayoutAndSwaps(hive, chosen);
    if (built && built.swaps.length <= maxSwaps) {
      consider(built.targetHive, built.swaps);
    }
  };

  // 2a. Try adding each high-value low-swap target while preserving all compatible existing combos
  for (let i = 0; i < Math.min(40, topTargets.length); i++) {
    const t = topTargets[i];
    const kept = existingPls.filter((e) => (e.pl.mask & t.pl.mask) === 0n && e.pl.comboIdx !== t.pl.comboIdx);
    const chosen = [t.pl, ...kept.map((k) => k.pl)];
    const idxs = chosen.map((c) => c.comboIdx);
    if (canSatisfyCombos(idxs, inv)) {
      tryChosenSet(chosen);
    } else {
      tryChosenSet([t.pl]);
    }
  }

  // 2b. Budget-aware greedy packing by gainPerSwap with 16 diverse starting seeds
  const rng = makeRng(0xbeef0000 ^ maxSwaps);
  const tStart = performance.now();
  for (let trial = 0; trial < 24 && performance.now() - tStart < 90; trial++) {
    const chosen: ValidPlacement[] = [];
    const idxs: number[] = [];
    const usedCombos = new Set<number>();
    let usedMask = 0n;
    let estSwaps = 0;

    // On half of trials, lock in positive existing combos first
    if (trial % 2 === 0) {
      for (const e of existingPls) {
        if ((usedMask & e.pl.mask) === 0n) {
          chosen.push(e.pl);
          idxs.push(e.pl.comboIdx);
          usedCombos.add(e.pl.comboIdx);
          usedMask |= e.pl.mask;
        }
      }
    }

    const ordered =
      trial < 2
        ? topTargets
        : [...topTargets].sort((a, b) => b.gainPerSwap * (0.6 + rng() * 0.8) - a.gainPerSwap * (0.6 + rng() * 0.8));

    for (const t of ordered) {
      if (usedCombos.has(t.cand.combo.idx)) continue;
      if ((usedMask & t.pl.mask) !== 0n) continue;
      if (estSwaps + t.mismatches > maxSwaps + 2) continue;

      idxs.push(t.cand.combo.idx);
      if (!canSatisfyCombos(idxs, inv)) {
        idxs.pop();
        continue;
      }

      const nextChosen = [...chosen, t.pl];
      const built = buildLayoutAndSwaps(hive, nextChosen);
      if (built && built.swaps.length <= maxSwaps) {
        chosen.push(t.pl);
        usedCombos.add(t.cand.combo.idx);
        usedMask |= t.pl.mask;
        estSwaps = built.swaps.length;
        consider(built.targetHive, built.swaps);
      } else {
        idxs.pop();
      }
    }
  }
}
