import { BEE_BY_ID, MUTATION_BY_ID, RARITY_HEX, SPRITE_COLS, SPRITE_ROWS, SPRITE_TILE } from '../data/bees';
import type { ComboDef } from '../data/combos';
import {
  formatSlotLabel,
  getActiveRowCount,
  HIVE_COLS,
  slotIndex,
  slotUp,
  type ActiveComboPlacement,
  type HiveState,
} from '../core/hive';
import { escapeAttr } from './tooltip';

const SQRT3 = Math.sqrt(3);

function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

function hexVertex(cx: number, cy: number, r: number, i: number): [number, number] {
  const a = ((i % 6) * Math.PI) / 3;
  return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
}

/**
 * Computes outer boundary segments around a set of hex cells so each active combo gets
 * a crisp, merged in-game style colored border!
 */
function buildComboOutlinePaths(
  cells: readonly { c: number; r: number }[],
  R: number,
  dx: number,
  dy: number,
  topOffsetY: number,
): string {
  // Neighbor shifts in (c, up) matching flat-top hex edge i -> i+1 (vertex 0 = rightmost (R, 0), clockwise in SVG y-down!)
  // Edge 0 (v0->v1): bottom-right (+1, -1)
  // Edge 1 (v1->v2): bottom (0, -2)
  // Edge 2 (v2->v3): bottom-left (-1, -1)
  // Edge 3 (v3->v4): top-left (-1, +1)
  // Edge 4 (v4->v5): top (0, +2)
  // Edge 5 (v5->v0): top-right (+1, +1)
  const edgeNeighbor: readonly [number, number][] = [
    [1, -1],
    [0, -2],
    [-1, -1],
    [-1, 1],
    [0, 2],
    [1, 1],
  ];

  const cellSet = new Set<string>();
  for (const cell of cells) {
    cellSet.add(`${cell.c},${slotUp(cell.c, cell.r)}`);
  }

  const segs: string[] = [];
  const rOut = R * 0.96;
  for (const cell of cells) {
    const u = slotUp(cell.c, cell.r);
    const cx = (cell.c - 1) * dx + R + 6;
    const cy = topOffsetY - u * dy;
    for (let e = 0; e < 6; e++) {
      const [dc, du] = edgeNeighbor[e];
      if (cellSet.has(`${cell.c + dc},${u + du}`)) continue;
      const [x1, y1] = hexVertex(cx, cy, rOut, e);
      const [x2, y2] = hexVertex(cx, cy, rOut, e + 1);
      segs.push(`M${x1.toFixed(1)},${y1.toFixed(1)}L${x2.toFixed(1)},${y2.toFixed(1)}`);
    }
  }
  return segs.join('');
}

export interface HexBoardOptions {
  hive: HiveState;
  activeCombos?: readonly ActiveComboPlacement[];
  rows?: number;
  selectedIdx?: number | null;
  highlightSwap?: { fromIdx: number; toIdx: number; label?: string } | null;
  showConfidenceFlags?: boolean;
  interactive?: boolean;
}

export function renderHexBoardSvg(opts: HexBoardOptions): string {
  const { hive, activeCombos = [], selectedIdx = null, highlightSwap = null, showConfidenceFlags = false } = opts;
  const rows = Math.max(5, Math.min(10, opts.rows ?? getActiveRowCount(hive)));

  const R = 24;
  const apothem = (R * SQRT3) / 2;
  const dx = R * 1.5;
  const dy = apothem;

  const maxU = rows * 2 + 1;
  const minU = 2;
  const padX = 6;
  const padY = 8;
  const topOffsetY = padY + apothem + maxU * dy;

  const width = padX * 2 + (HIVE_COLS - 1) * dx + R * 2;
  const height = padY * 2 + (maxU - minU) * dy + apothem * 2;

  // Map slotIdx -> combo names for rich hover tooltips
  const comboBySlot = new Map<number, ActiveComboPlacement>();
  for (const act of activeCombos) {
    for (const c of act.cells) comboBySlot.set(c.idx, act);
  }

  const sheetW = SPRITE_COLS * SPRITE_TILE;
  const sheetH = SPRITE_ROWS * SPRITE_TILE;

  const slotEls: string[] = [];

  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= HIVE_COLS; c++) {
      const idx = slotIndex(c, r);
      const slot = hive.slots[idx];
      const u = slotUp(c, r);
      const cx = (c - 1) * dx + R + padX;
      const cy = topOffsetY - u * dy;
      const isSelected = selectedIdx === idx;
      const isSwapA = highlightSwap?.fromIdx === idx;
      const isSwapB = highlightSwap?.toIdx === idx;

      const act = comboBySlot.get(idx);
      const tipLines = [
        `${formatSlotLabel(slot, c, r)} — Col ${c}, Row ${r}`,
      ];
      if (act) {
        tipLines.push(`Active Combo: ${act.combo.name}`);
        tipLines.push(...act.combo.effects);
      }
      if (showConfidenceFlags && slot.beeId > 0 && slot.confidence !== undefined) {
        tipLines.push(`Scan confidence: ${Math.round(slot.confidence * 100)}%`);
      }
      if (opts.interactive) {
        tipLines.push('Click to edit slot');
      }

      const bee = slot.beeId > 0 ? BEE_BY_ID[slot.beeId] : null;
      const fill = bee
        ? RARITY_HEX[bee.rarity]
        : slot.unlocked
          ? '#4b3b17'
          : '#1e222c';
      const frame = bee ? '#d89614' : slot.unlocked ? '#8a661e' : '#323848';

      let inner = `<polygon points="${hexPoints(cx, cy, R * 0.96)}" fill="${frame}" stroke="#2a1d07" stroke-width="1.4"/>`;

      if (bee) {
        if (slot.gifted) {
          inner += `<polygon points="${hexPoints(cx, cy, R * 0.85)}" fill="#ffe838"/>`;
          inner += `<polygon points="${hexPoints(cx, cy, R * 0.71)}" fill="${fill}"/>`;
        } else {
          inner += `<polygon points="${hexPoints(cx, cy, R * 0.83)}" fill="${fill}"/>`;
        }
        const fSz = R * 1.18;
        const fx = cx - fSz / 2;
        const fy = cy - fSz / 2;
        const vx = bee.spriteCol * SPRITE_TILE;
        const vy = bee.spriteRow * SPRITE_TILE;
        inner += `<svg x="${fx.toFixed(1)}" y="${fy.toFixed(1)}" width="${fSz.toFixed(1)}" height="${fSz.toFixed(1)}" viewBox="${vx} ${vy} ${SPRITE_TILE} ${SPRITE_TILE}"><image href="/bee-faces.webp" width="${sheetW}" height="${sheetH}"/></svg>`;

        if (slot.gifted) {
          inner += `<text x="${(cx + R * 0.44).toFixed(1)}" y="${(cy - R * 0.34).toFixed(1)}" font-size="10" font-weight="700" fill="#fff7b0" stroke="#473300" stroke-width="2" paint-order="stroke" text-anchor="middle">★</text>`;
        }

        if (slot.mutationId > 0) {
          const mut = MUTATION_BY_ID[slot.mutationId];
          if (mut) {
            inner += `<rect x="${(cx - R * 0.82).toFixed(1)}" y="${(cy + R * 0.14).toFixed(1)}" width="22" height="11" rx="3" fill="#101319" stroke="${mut.hex}" stroke-width="1.2"/>`;
            inner += `<text x="${(cx - R * 0.82 + 11).toFixed(1)}" y="${(cy + R * 0.14 + 8.3).toFixed(1)}" font-size="7.2" font-weight="700" fill="${mut.hex}" text-anchor="middle">${mut.short}</text>`;
          }
        }

        if (showConfidenceFlags && slot.confidence !== undefined && slot.confidence < 0.62) {
          inner += `<circle cx="${(cx + R * 0.56).toFixed(1)}" cy="${(cy + R * 0.42).toFixed(1)}" r="7" fill="#f59e0b" stroke="#181205" stroke-width="1.4"/>`;
          inner += `<text x="${(cx + R * 0.56).toFixed(1)}" y="${(cy + R * 0.42 + 3.2).toFixed(1)}" font-size="9.5" font-weight="800" fill="#141004" text-anchor="middle">?</text>`;
        }
      } else {
        inner += `<polygon points="${hexPoints(cx, cy, R * 0.81)}" fill="${fill}"/>`;
        if (!slot.unlocked) {
          inner += `<text x="${cx.toFixed(1)}" y="${(cy + 3).toFixed(1)}" font-size="8.5" fill="#5e6880" text-anchor="middle">LOCK</text>`;
        }
      }

      if (isSwapA || isSwapB) {
        const ringCol = isSwapA ? '#4bf6e0' : '#ff6b6b';
        inner += `<polygon points="${hexPoints(cx, cy, R * 0.94)}" fill="none" stroke="${ringCol}" stroke-width="3.2"/>`;
      }

      inner += `<polygon class="hex-hit-outline" points="${hexPoints(cx, cy, R * 0.95)}" fill="transparent" stroke="transparent" stroke-width="2"/>`;

      slotEls.push(
        `<g class="hex-slot${isSelected ? ' selected' : ''}" data-slot-idx="${idx}" data-tip="${escapeAttr(tipLines.join('\n'))}">${inner}</g>`,
      );
    }
  }

  // Active combo outlines rendered cleanly on top
  const outlineEls: string[] = [];
  for (const act of activeCombos) {
    const d = buildComboOutlinePaths(act.cells, R, dx, dy, topOffsetY);
    if (!d) continue;
    outlineEls.push(
      `<path d="${d}" fill="none" stroke="#101218" stroke-width="5.2" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`,
      `<path d="${d}" fill="none" stroke="${act.combo.color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" pointer-events="none"/>`,
    );
  }

  // Swap arrow overlay when inspecting a specific Slot-Swapper step
  let swapOverlay = '';
  if (highlightSwap) {
    const posOf = (idx: number) => {
      const c = (idx % HIVE_COLS) + 1;
      const r = Math.floor(idx / HIVE_COLS) + 1;
      const u = slotUp(c, r);
      return [(c - 1) * dx + R + padX, topOffsetY - u * dy] as const;
    };
    const [x1, y1] = posOf(highlightSwap.fromIdx);
    const [x2, y2] = posOf(highlightSwap.toIdx);
    swapOverlay = `
      <line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"
        stroke="#0b0d12" stroke-width="6" stroke-linecap="round" pointer-events="none"/>
      <line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"
        stroke="#f5c518" stroke-width="3" stroke-dasharray="5 4" stroke-linecap="round" pointer-events="none"/>
      <circle cx="${x1.toFixed(1)}" cy="${y1.toFixed(1)}" r="5" fill="#4bf6e0" stroke="#0b0d12" stroke-width="1.5" pointer-events="none"/>
      <circle cx="${x2.toFixed(1)}" cy="${y2.toFixed(1)}" r="5" fill="#ff6b6b" stroke="#0b0d12" stroke-width="1.5" pointer-events="none"/>
    `;
  }

  return `<svg class="hex-svg" viewBox="0 0 ${width.toFixed(1)} ${height.toFixed(1)}" xmlns="http://www.w3.org/2000/svg">${slotEls.join('')}${outlineEls.join('')}${swapOverlay}</svg>`;
}

/**
 * Renders a tiny inline SVG preview of a single combo's exact hex shape (used in Combo Browser & Near-Misses).
 */
export function renderMiniComboSvg(combo: ComboDef): string {
  const R = 11;
  const apothem = (R * SQRT3) / 2;
  const dx = R * 1.5;
  const dy = apothem;
  const sheetW = SPRITE_COLS * SPRITE_TILE;
  const sheetH = SPRITE_ROWS * SPRITE_TILE;

  let minX = 1e9;
  let maxX = -1e9;
  let minY = 1e9;
  let maxY = -1e9;

  const coords = combo.slots.map((s) => {
    const u = slotUp(s[1], s[2]);
    const x = s[1] * dx;
    const y = -u * dy;
    if (x - R < minX) minX = x - R;
    if (x + R > maxX) maxX = x + R;
    if (y - apothem < minY) minY = y - apothem;
    if (y + apothem > maxY) maxY = y + apothem;
    return { beeId: s[0], gifted: s[3] === 1, x, y };
  });

  const pad = 3;
  const vw = maxX - minX + pad * 2;
  const vh = maxY - minY + pad * 2;
  const ox = -minX + pad;
  const oy = -minY + pad;

  const parts: string[] = [];
  for (const pt of coords) {
    const bee = BEE_BY_ID[pt.beeId];
    const cx = pt.x + ox;
    const cy = pt.y + oy;
    const fill = bee ? RARITY_HEX[bee.rarity] : '#666';
    parts.push(`<polygon points="${hexPoints(cx, cy, R)}" fill="${pt.gifted ? '#ffe838' : combo.color}" stroke="#16181e" stroke-width="1"/>`);
    parts.push(`<polygon points="${hexPoints(cx, cy, R * 0.78)}" fill="${fill}"/>`);
    if (bee) {
      const sz = R * 1.15;
      parts.push(
        `<svg x="${(cx - sz / 2).toFixed(1)}" y="${(cy - sz / 2).toFixed(1)}" width="${sz.toFixed(1)}" height="${sz.toFixed(1)}" viewBox="${bee.spriteCol * SPRITE_TILE} ${bee.spriteRow * SPRITE_TILE} ${SPRITE_TILE} ${SPRITE_TILE}"><image href="/bee-faces.webp" width="${sheetW}" height="${sheetH}"/></svg>`,
      );
    }
  }

  return `<svg width="${Math.min(72, Math.round(vw * 1.1))}" height="${Math.min(64, Math.round(vh * 1.1))}" viewBox="0 0 ${vw.toFixed(1)} ${vh.toFixed(1)}" style="flex-shrink:0" xmlns="http://www.w3.org/2000/svg">${parts.join('')}</svg>`;
}
