import { cloneHive, countBees, findActiveCombos, HIVE_COLS, slotIndex, type HiveState } from '../core/hive';
import type { DetectionResult, ManualGridSpec } from '../cv/hiveDetector';
import { renderHexBoardSvg } from './hexBoard';
import { openBeePickerModal } from './beePicker';
import { escapeHtml, tipButtonHtml } from './tooltip';

export interface VerifyViewContext {
  imageBitmap: ImageBitmap;
  detection: DetectionResult;
  onRescan: (manual: ManualGridSpec) => Promise<DetectionResult>;
  onConfirm: (verifiedHive: HiveState) => void;
  onCancel: () => void;
}

const SQRT3 = Math.sqrt(3);

function canonicalXYLocal(c: number, r: number): [number, number] {
  const u = c % 2 === 0 ? r * 2 + 1 : r * 2;
  return [(c - 1) * 1.5, -u * (SQRT3 / 2)];
}

function applyHLocal(H: readonly number[], x: number, y: number): [number, number] {
  const d = H[6] * x + H[7] * y + H[8];
  if (Math.abs(d) < 1e-9) return [0, 0];
  return [(H[0] * x + H[1] * y + H[2]) / d, (H[3] * x + H[4] * y + H[5]) / d];
}

export function mountVerifyView(container: HTMLElement, ctx: VerifyViewContext): () => void {
  let hive = cloneHive(ctx.detection.hive);
  // Preserve transient confidence values from detection
  for (let i = 0; i < hive.slots.length; i++) {
    hive.slots[i].confidence = ctx.detection.hive.slots[i].confidence;
  }
  let detection = ctx.detection;
  let rows = detection.rows;
  let adjustMode = !detection.gridFound;
  let corners: ManualGridSpec = {
    tl: { ...detection.corners.tl },
    tr: { ...detection.corners.tr },
    bl: { ...detection.corners.bl },
    br: { ...detection.corners.br },
    rows: detection.rows,
  };
  let showPreviewOnMobile = true;
  let draggingKey: 'tl' | 'tr' | 'bl' | 'br' | null = null;
  let rescanning = false;
  let shotCanvas: HTMLCanvasElement | null = null;

  const getFlagged = (): number[] => {
    const out: number[] = [];
    for (let r = 1; r <= rows; r++) {
      for (let c = 1; c <= HIVE_COLS; c++) {
        const idx = slotIndex(c, r);
        const s = hive.slots[idx];
        if (s.beeId > 0 && s.confidence !== undefined && s.confidence < 0.62) {
          out.push(idx);
        }
      }
    }
    return out;
  };

  const drawOverlayCanvas = () => {
    if (!shotCanvas) return;
    const bmp = ctx.imageBitmap;
    const maxEdge = 680;
    const sc = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
    const cw = Math.max(1, Math.round(bmp.width * sc));
    const ch = Math.max(1, Math.round(bmp.height * sc));
    if (shotCanvas.width !== cw || shotCanvas.height !== ch) {
      shotCanvas.width = cw;
      shotCanvas.height = ch;
    }
    const g = shotCanvas.getContext('2d');
    if (!g) return;
    g.clearRect(0, 0, cw, ch);
    g.drawImage(bmp, 0, 0, cw, ch);

    if (!adjustMode) {
      // Draw detected hex grid polygons over screenshot
      g.lineWidth = 1.6;
      for (let r = 1; r <= rows; r++) {
        for (let c = 1; c <= HIVE_COLS; c++) {
          const idx = slotIndex(c, r);
          const s = hive.slots[idx];
          if (!s.unlocked && s.beeId === 0) continue;
          const [gx, gy] = canonicalXYLocal(c, r);
          g.beginPath();
          for (let k = 0; k < 6; k++) {
            const ang = (k * Math.PI) / 3;
            const [nx, ny] = applyHLocal(detection.normH, gx + 0.9 * Math.cos(ang), gy + 0.9 * Math.sin(ang));
            const px = nx * cw;
            const py = ny * ch;
            if (k === 0) g.moveTo(px, py);
            else g.lineTo(px, py);
          }
          g.closePath();
          const lowConf = s.beeId > 0 && s.confidence !== undefined && s.confidence < 0.62;
          g.strokeStyle = lowConf ? '#f59e0b' : s.beeId > 0 ? '#3ddc84' : 'rgba(200,210,230,0.45)';
          g.stroke();
        }
      }
    } else {
      // Draw draggable 4-corner quad + corner handles
      const pts: { key: 'tl' | 'tr' | 'bl' | 'br'; label: string; x: number; y: number }[] = [
        { key: 'tl', label: `TL (1,${corners.rows})`, x: corners.tl.x * cw, y: corners.tl.y * ch },
        { key: 'tr', label: `TR (5,${corners.rows})`, x: corners.tr.x * cw, y: corners.tr.y * ch },
        { key: 'br', label: 'BR (5,1)', x: corners.br.x * cw, y: corners.br.y * ch },
        { key: 'bl', label: 'BL (1,1)', x: corners.bl.x * cw, y: corners.bl.y * ch },
      ];
      g.strokeStyle = '#f5c518';
      g.lineWidth = 2.5;
      g.setLineDash([6, 4]);
      g.beginPath();
      pts.forEach((p, i) => (i === 0 ? g.moveTo(p.x, p.y) : g.lineTo(p.x, p.y)));
      g.closePath();
      g.stroke();
      g.setLineDash([]);

      for (const p of pts) {
        g.beginPath();
        g.arc(p.x, p.y, 11, 0, Math.PI * 2);
        g.fillStyle = draggingKey === p.key ? '#4bf6e0' : '#f5c518';
        g.fill();
        g.lineWidth = 2.2;
        g.strokeStyle = '#111';
        g.stroke();

        g.font = 'bold 11px system-ui, sans-serif';
        g.fillStyle = '#000';
        g.fillRect(p.x - 24, p.y - 25, 48, 13);
        g.fillStyle = '#fff';
        g.textAlign = 'center';
        g.fillText(p.label, p.x, p.y - 15);
      }
    }
  };

  const openEditorForSlot = (idx: number) => {
    const flagged = getFlagged().filter((i) => i !== idx);
    openBeePickerModal({
      slotIdx: idx,
      current: hive.slots[idx],
      hasNextFlagged: flagged.length > 0,
      onSave: (next) => {
        hive.slots[idx] = next;
        render();
      },
      onClose: () => {},
      onJumpNextFlagged: () => {
        const nextFlags = getFlagged();
        if (nextFlags.length > 0) openEditorForSlot(nextFlags[0]);
      },
    });
  };

  const render = () => {
    const flagged = getFlagged();
    const beeCount = countBees(hive);
    const active = findActiveCombos(hive);

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title" style="font-size:18px">Is this your hive? Please double check.</h2>
            <div class="muted" style="font-size:12px;margin-top:2px">
              Detected <strong>${beeCount} bees</strong> across <strong>${rows} rows</strong> in ${detection.elapsedMs}ms.
              Click any hex slot to fix bee type, Gifted ★, or Mutation.
            </div>
          </div>
          <div class="btn-row">
            <button type="button" id="vv-cancel">Back</button>
            <button type="button" class="primary" id="vv-confirm">Confirm & Analyze →</button>
          </div>
        </div>

        ${
          detection.warning
            ? `<div class="banner warn"><span>${escapeHtml(detection.warning)}</span></div>`
            : ''
        }

        ${
          flagged.length > 0
            ? `<div class="banner warn">
                <span><strong>${flagged.length} slot${flagged.length === 1 ? '' : 's'}</strong> marked with <span class="badge warn">?</span> had lower scan confidence (e.g. flying bee or combo outline). Double check those first!</span>
                <button type="button" class="small" id="vv-jump-flag">Review Flagged (?)</button>
              </div>`
            : `<div class="banner good"><span>All detected slots look crisp! Give it a quick glance and confirm when ready.</span></div>`
        }

        <div class="verify-layout">
          <div>
            <div class="card-header" style="margin-bottom:6px">
              <strong style="font-size:13px">
                Uploaded Screenshot Overlay
                ${tipButtonHtml('Green hexes = confident scan. Amber hexes = double check. Use Adjust Grid Corners if the angle was skewed.')}
              </strong>
              <div class="btn-row">
                <button type="button" class="small" id="vv-toggle-shot">${showPreviewOnMobile ? 'Hide Photo' : 'Show Photo'}</button>
                <button type="button" class="small${adjustMode ? ' active' : ''}" id="vv-toggle-adjust">Adjust Grid Corners</button>
              </div>
            </div>

            ${
              adjustMode
                ? `<div class="banner" style="font-size:12px">
                    <span>Drag the 4 yellow handles onto the centers of slots <strong>(1,${corners.rows})</strong>, <strong>(5,${corners.rows})</strong>, <strong>(1,1)</strong>, <strong>(5,1)</strong>:</span>
                    <div class="btn-row">
                      <label style="font-size:12px">Rows:
                        <select id="vv-adj-rows" style="min-height:28px;padding:2px 6px">
                          ${[5, 6, 7, 8, 9, 10].map((rv) => `<option value="${rv}"${rv === corners.rows ? ' selected' : ''}>${rv} (${rv * 5} max)</option>`).join('')}
                        </select>
                      </label>
                      <button type="button" class="primary small" id="vv-rescan"${rescanning ? ' disabled' : ''}>${rescanning ? 'Scanning...' : 'Re-Scan'}</button>
                    </div>
                  </div>`
                : ''
            }

            <div class="shot-preview-wrap" style="${showPreviewOnMobile ? '' : 'display:none'}">
              <canvas class="shot-canvas" id="vv-shot-canvas"></canvas>
            </div>
          </div>

          <div class="hex-board-wrap">
            <div style="display:flex;align-items:center;justify-content:space-between;width:100%;max-width:350px;gap:6px">
              <strong style="font-size:13px">Detected Hive (${active.length} active combo${active.length === 1 ? '' : 's'})</strong>
              <label style="font-size:12px;color:var(--muted)">Rows:
                <select id="vv-board-rows" style="min-height:26px;padding:2px 6px">
                  ${[5, 6, 7, 8, 9, 10].map((rv) => `<option value="${rv}"${rv === rows ? ' selected' : ''}>${rv}</option>`).join('')}
                </select>
              </label>
            </div>
            <div id="vv-board" style="width:100%;display:flex;justify-content:center">
              ${renderHexBoardSvg({
                hive,
                activeCombos: active,
                rows,
                showConfidenceFlags: true,
                interactive: true,
              })}
            </div>
            <div class="muted" style="font-size:11px;text-align:center">
              Tip: Mutations are shown on level digits (red/green/purple/cyan); golden/brown mutations can be added manually if needed.
            </div>
          </div>
        </div>
      </div>
    `;

    shotCanvas = container.querySelector('#vv-shot-canvas') as HTMLCanvasElement | null;
    drawOverlayCanvas();
    bindCanvasDrag();

    container.querySelector('#vv-cancel')?.addEventListener('click', () => {
      cleanupCanvas();
      ctx.onCancel();
    });

    container.querySelector('#vv-confirm')?.addEventListener('click', () => {
      cleanupCanvas();
      // Strip transient confidence fields before saving
      const clean = cloneHive(hive);
      ctx.onConfirm(clean);
    });

    container.querySelector('#vv-jump-flag')?.addEventListener('click', () => {
      const f = getFlagged();
      if (f.length > 0) openEditorForSlot(f[0]);
    });

    container.querySelector('#vv-toggle-shot')?.addEventListener('click', () => {
      showPreviewOnMobile = !showPreviewOnMobile;
      render();
    });

    container.querySelector('#vv-toggle-adjust')?.addEventListener('click', () => {
      adjustMode = !adjustMode;
      render();
    });

    container.querySelector('#vv-adj-rows')?.addEventListener('change', (e) => {
      corners.rows = Number((e.target as HTMLSelectElement).value);
      drawOverlayCanvas();
    });

    container.querySelector('#vv-board-rows')?.addEventListener('change', (e) => {
      const nextRows = Number((e.target as HTMLSelectElement).value);
      rows = nextRows;
      corners.rows = nextRows;
      // Unlock all slots up to nextRows and lock empty slots above nextRows
      for (let r = 1; r <= 10; r++) {
        for (let c = 1; c <= HIVE_COLS; c++) {
          const s = hive.slots[slotIndex(c, r)];
          if (r <= nextRows) {
            s.unlocked = true;
          } else if (s.beeId === 0) {
            s.unlocked = false;
          }
        }
      }
      render();
    });

    container.querySelector('#vv-rescan')?.addEventListener('click', async () => {
      rescanning = true;
      render();
      try {
        detection = await ctx.onRescan({ ...corners });
        hive = cloneHive(detection.hive);
        for (let i = 0; i < hive.slots.length; i++) {
          hive.slots[i].confidence = detection.hive.slots[i].confidence;
        }
        rows = detection.rows;
        adjustMode = false;
      } finally {
        rescanning = false;
        render();
      }
    });

    container.querySelector('#vv-board')?.addEventListener('click', (e) => {
      const g = (e.target as Element).closest('[data-slot-idx]') as HTMLElement | null;
      if (!g) return;
      openEditorForSlot(Number(g.dataset.slotIdx));
    });
  };

  const bindCanvasDrag = () => {
    if (!shotCanvas || !adjustMode) return;
    const canvas = shotCanvas;

    const getNormCoords = (ev: PointerEvent): { x: number; y: number } => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: Math.max(0.01, Math.min(0.99, (ev.clientX - rect.left) / rect.width)),
        y: Math.max(0.01, Math.min(0.99, (ev.clientY - rect.top) / rect.height)),
      };
    };

    canvas.addEventListener('pointerdown', (ev) => {
      const p = getNormCoords(ev);
      const keys: ('tl' | 'tr' | 'bl' | 'br')[] = ['tl', 'tr', 'bl', 'br'];
      let bestK: 'tl' | 'tr' | 'bl' | 'br' | null = null;
      let bestD = 0.08;
      for (const k of keys) {
        const d = Math.hypot(corners[k].x - p.x, corners[k].y - p.y);
        if (d < bestD) {
          bestD = d;
          bestK = k;
        }
      }
      if (bestK) {
        draggingKey = bestK;
        canvas.setPointerCapture(ev.pointerId);
        drawOverlayCanvas();
      }
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!draggingKey) return;
      corners[draggingKey] = getNormCoords(ev);
      drawOverlayCanvas();
    });

    const endDrag = () => {
      if (draggingKey) {
        draggingKey = null;
        drawOverlayCanvas();
      }
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  };

  const cleanupCanvas = () => {
    if (shotCanvas) {
      shotCanvas.width = 0;
      shotCanvas.height = 0;
      shotCanvas = null;
    }
  };

  render();
  return cleanupCanvas;
}
