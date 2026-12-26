import { describe, expect, it } from 'vitest';
import { BEE_BY_NAME, BEES } from '../src/data/bees';
import { COMBOS } from '../src/data/combos';
import { BUILTIN_PRESET_MAP } from '../src/data/stats';
import {
  cloneHive,
  createEmptyHive,
  findActiveCombos,
  slotIndex,
  slotUp,
  upToRow,
} from '../src/core/hive';
import { decodeShareCode, encodeShareCode } from '../src/core/storage';
import { optimizeHive } from '../src/solver/optimizer';
import { applyHomography, canonicalXY, fitHomography } from '../src/cv/hiveDetector';

function place(hive: ReturnType<typeof createEmptyHive>, c: number, r: number, name: string, gifted = false, mutationId = 0) {
  const b = BEE_BY_NAME[name.toLowerCase()];
  if (!b) throw new Error(`Unknown bee ${name}`);
  hive.slots[slotIndex(c, r)] = { beeId: b.id, gifted, mutationId, unlocked: true };
}

describe('Game Data & BSS Hex Geometry', () => {
  it('has all 46 bees and 204 hive combos with structured stats', () => {
    expect(BEES.length).toBe(46);
    expect(COMBOS.length).toBe(204);
    for (const c of COMBOS) {
      expect(Object.keys(c.stats).length).toBeGreaterThan(0);
    }
  });

  it('roundtrips slotUp and upToRow across all 50 slots', () => {
    for (let c = 1; c <= 5; c++) {
      for (let r = 1; r <= 10; r++) {
        const u = slotUp(c, r);
        expect(upToRow(c, u)).toBe(r);
      }
    }
  });

  it('detects Swift Scooper (volligator screenshot 1) and Blue Team Go! (Roksi2705 screenshot 4) at exact live-game coordinates', () => {
    const h1 = createEmptyHive(5);
    place(h1, 3, 3, 'Hasty');
    place(h1, 4, 2, 'Hasty');
    place(h1, 4, 1, 'Hasty');
    const a1 = findActiveCombos(h1);
    expect(a1.map((x) => x.combo.name)).toContain('Swift Scooper');

    const h2 = createEmptyHive(5);
    place(h2, 2, 1, 'Bucko');
    place(h2, 3, 2, 'Bumble');
    place(h2, 4, 1, 'Cool');
    const a2 = findActiveCombos(h2);
    expect(a2.map((x) => x.combo.name)).toContain('Blue Team Go!');
  });
});

describe('Compact Cookie / Share Code Codec', () => {
  it('roundtrips a full 50-bee hive + custom weights + pins/bans well under 2000 chars', () => {
    const hive = createEmptyHive(10);
    for (let r = 1; r <= 10; r++) {
      for (let c = 1; c <= 5; c++) {
        const bee = BEES[((r - 1) * 5 + (c - 1)) % BEES.length];
        hive.slots[slotIndex(c, r)] = {
          beeId: bee.id,
          gifted: (r + c) % 2 === 0,
          mutationId: (r + c) % 9,
          unlocked: true,
        };
      }
    }
    const weights = { ...BUILTIN_PRESET_MAP.blue.weights, bluePollen: 7.5, honeyPerGoo: 3.5 };
    const code = encodeShareCode({
      hive,
      presetId: 'blue',
      weights,
      pinnedIds: ['HC376', 'HC505'],
      bannedIds: ['HC495'],
      maxSwaps: 4,
    });

    expect(code.startsWith('BSS1:')).toBe(true);
    expect(code.length).toBeLessThan(300);

    const decoded = decodeShareCode(code);
    expect(decoded.maxSwaps).toBe(4);
    expect(decoded.weights.bluePollen).toBe(7.5);
    expect(decoded.weights.honeyPerGoo).toBe(3.5);
    expect(decoded.pinnedIds).toEqual(['HC376', 'HC505']);
    expect(decoded.bannedIds).toEqual(['HC495']);
    expect(decoded.hive.slots).toEqual(hive.slots);
  });
});

describe('Slot-Swapper Optimizer', () => {
  it('finds exact 1-swap solution to form Blue Team Go!', () => {
    const hive = createEmptyHive(5);
    // Bucko at (2,1), Bumble at (3,2), Cool misplaced at (1,5) instead of (4,1)
    place(hive, 2, 1, 'Bucko');
    place(hive, 3, 2, 'Bumble');
    place(hive, 1, 5, 'Cool');

    const res = optimizeHive({
      hive,
      weights: BUILTIN_PRESET_MAP.blue.weights,
      pinnedIds: [],
      bannedIds: [],
      maxSwaps: 1,
    });

    expect(res.currentActive.length).toBe(0);
    expect(res.swaps.length).toBe(1);
    expect(res.optimizedActive.map((a) => a.combo.name)).toContain('Blue Team Go!');

    // Verify applying emitted swaps reproduces optimizedHive exactly!
    const sim = cloneHive(hive);
    for (const st of res.swaps) {
      const a = sim.slots[st.fromIdx];
      const b = sim.slots[st.toIdx];
      sim.slots[st.fromIdx] = { ...b, unlocked: a.unlocked };
      sim.slots[st.toIdx] = { ...a, unlocked: b.unlocked };
    }
    expect(findActiveCombos(sim).map((a) => a.combo.name)).toEqual(
      res.optimizedActive.map((a) => a.combo.name),
    );
  });

  it('strictly enforces maxSwaps budget on a dense 35-bee endgame hive', () => {
    const hive = createEmptyHive(7);
    const names = [
      'Baby', 'Frosty', 'Diamond', 'Diamond', 'Music',
      'Bumble', 'Music', 'Honey', 'Bubble', 'Buoyant',
      'Cool', 'Bucko', 'Tadpole', 'Bubble', 'Ninja',
      'Looker', 'Cobalt', 'Buoyant', 'Commander', 'Lion',
      'Tabby', 'Gummy', 'Tadpole', 'Stubborn', 'Exhausted',
      'Bear', 'Fuzzy', 'Shocked', 'Basic', 'Bomber',
      'Vicious', 'Photon', 'Demo', 'Hasty', 'Shy',
    ];
    names.forEach((nm, i) => {
      const c = (i % 5) + 1;
      const r = Math.floor(i / 5) + 1;
      place(hive, c, r, nm, true, 0);
    });

    const resBudget3 = optimizeHive({
      hive,
      weights: BUILTIN_PRESET_MAP.blue.weights,
      pinnedIds: [],
      bannedIds: [],
      maxSwaps: 3,
    });
    expect(resBudget3.swaps.length).toBeLessThanOrEqual(3);
    expect(resBudget3.optimizedScore).toBeGreaterThanOrEqual(resBudget3.currentScore);

    const resUnlim = optimizeHive({
      hive,
      weights: BUILTIN_PRESET_MAP.blue.weights,
      pinnedIds: [],
      bannedIds: [],
      maxSwaps: 0,
    });
    expect(resUnlim.optimizedScore).toBeGreaterThan(resBudget3.currentScore);

    // Replay swaps on fresh hive clone and verify exact live-game active combos match!
    const sim = cloneHive(hive);
    for (const st of resUnlim.swaps) {
      const a = sim.slots[st.fromIdx];
      const b = sim.slots[st.toIdx];
      sim.slots[st.fromIdx] = { ...b, unlocked: a.unlocked };
      sim.slots[st.toIdx] = { ...a, unlocked: b.unlocked };
    }
    expect(findActiveCombos(sim).map((a) => a.combo.id)).toEqual(
      resUnlim.optimizedActive.map((a) => a.combo.id),
    );
  });
});

describe('CV Homography & Geometry', () => {
  it('fits exact projective homography across skewed 4-corner hive coordinates', () => {
    const src: [number, number][] = [
      canonicalXY(1, 5),
      canonicalXY(5, 5),
      canonicalXY(1, 1),
      canonicalXY(5, 1),
    ];
    const dst: [number, number][] = [
      [0.24, 0.21],
      [0.75, 0.19],
      [0.20, 0.72],
      [0.79, 0.74],
    ];
    const H = fitHomography(src, dst);
    expect(H).not.toBeNull();
    for (let i = 0; i < 4; i++) {
      const [px, py] = applyHomography(H!, src[i][0], src[i][1]);
      expect(px).toBeCloseTo(dst[i][0], 5);
      expect(py).toBeCloseTo(dst[i][1], 5);
    }
  });
});

