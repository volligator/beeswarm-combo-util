import { BEE_BY_NAME, MUTATION_BY_ID } from './data/bees';
import {
  BUILTIN_PRESET_MAP,
  BUILTIN_PRESETS,
  explainComboScore,
  STAT_META_BY_KEY,
  type StatCategory,
  type StatKey,
  type WeightKey,
  type WeightPreset,
} from './data/stats';
import {
  cloneHive,
  countBees,
  createEmptyHive,
  findActiveCombos,
  formatSlotLabel,
  getActiveRowCount,
  HIVE_COLS,
  slotIndex,
  type ActiveComboPlacement,
  type HiveState,
} from './core/hive';
import {
  clearSavedCookies,
  createDefaultConfig,
  hasSavedHiveCookie,
  loadSavedConfig,
  saveConfigToCookie,
  type UserConfig,
} from './core/storage';
import type { OptimizationResult, SwapStep } from './solver/optimizer';
import type { DetectionResult } from './cv/hiveDetector';
import { renderHexBoardSvg, renderMiniComboSvg } from './ui/hexBoard';
import { openBeePickerModal } from './ui/beePicker';
import { openFeedbackModal, openImportExportModal, openPrivacyModal } from './ui/modals';
import { mountVerifyView } from './ui/verifyView';
import { formatWeightSummary, renderComboBrowser, renderWeightsEditor } from './ui/weightsPanel';
import { escapeAttr, escapeHtml, initTooltips, tipButtonHtml } from './ui/tooltip';

const GITHUB_REPO_URL = 'https://github.com/volligator/beeswarm-combo-util';
const BSS_WIKI_URL = 'https://bsswiki.com/hive-combos';

type ViewMode = 'start' | 'verify' | 'analyze';
type AnalyzeTab = 'plan' | 'weights' | 'combos' | 'nearmiss';
type BoardPreviewMode = 'optimized' | 'current' | 'step';

let config: UserConfig = loadSavedConfig();
let currentView: ViewMode = hasSavedHiveCookie() && countBees(config.hive) > 0 ? 'analyze' : 'start';
let analyzeTab: AnalyzeTab = 'plan';
let boardPreview: BoardPreviewMode = 'optimized';
let activeSwapStepIdx = 0;
const openWeightCategories = new Set<StatCategory>(['Pollen']);
let rowNotice: string | null = null;
let scanGeneration = 0;

// Persistent hidden file input so `#nav-scan` works synchronously inside iOS Safari click gestures!
const globalFileInput = document.createElement('input');
globalFileInput.type = 'file';
globalFileInput.accept = 'image/*';
globalFileInput.className = 'sr-only';
document.body.appendChild(globalFileInput);
globalFileInput.addEventListener('change', () => {
  const f = globalFileInput.files?.[0];
  globalFileInput.value = '';
  if (f) void handleScreenshotFile(f);
});

let optResult: OptimizationResult | null = null;
let optRunning = false;
let optError: string | null = null;
let optDebounceTimer: number | null = null;

// Transient CV state — strictly disposed on leaving Verify view!
let activeVerifyBitmap: ImageBitmap | null = null;
let activeVerifyCleanup: (() => void) | null = null;
let activeDetection: DetectionResult | null = null;
let cvLoadingMsg: string | null = null;

const appRoot = document.getElementById('app') as HTMLElement;

async function releaseCvMemory(): Promise<void> {
  scanGeneration++;
  if (activeVerifyCleanup) {
    activeVerifyCleanup();
    activeVerifyCleanup = null;
  }
  if (activeVerifyBitmap) {
    activeVerifyBitmap.close();
    activeVerifyBitmap = null;
  }
  activeDetection = null;
  // Dispose cached CV templates if the CV chunk was ever loaded
  if (cvModuleLoaded) {
    const mod = await import('./cv/hiveDetector');
    mod.disposeDetectorResources();
  }
}

let cvModuleLoaded = false;

async function handleScreenshotFile(file: File | Blob): Promise<void> {
  await releaseCvMemory();
  const myGen = ++scanGeneration;
  cvLoadingMsg = 'Loading client-side hive scanner & detecting slots...';
  currentView = 'start';
  render();
  try {
    const bitmap = await createImageBitmap(file);
    if (myGen !== scanGeneration) {
      bitmap.close();
      return;
    }
    activeVerifyBitmap = bitmap;
    const cv = await import('./cv/hiveDetector');
    cvModuleLoaded = true;
    const det = await cv.detectHiveFromImage(bitmap);
    if (myGen !== scanGeneration) {
      return;
    }
    activeDetection = det;
    cvLoadingMsg = null;
    currentView = 'verify';
    render();
  } catch (err) {
    if (myGen !== scanGeneration) return;
    cvLoadingMsg = null;
    await releaseCvMemory();
    window.alert(
      'Could not read that screenshot: ' + (err instanceof Error ? err.message : String(err)),
    );
    render();
  }
}

/**
 * Patches ONLY live solver metrics, status badge, hive board SVG, and Plan/NearMiss tab content
 * without tearing down active sliders or <details> accordions!
 */
function patchAnalyzeLiveUi(): boolean {
  if (currentView !== 'analyze') return false;
  const kpis = appRoot.querySelector('#an-kpis');
  const statusWrap = appRoot.querySelector('#an-opt-status');
  const boardWrap = appRoot.querySelector('#an-board');
  if (!kpis || !statusWrap || !boardWrap) return false;

  const res = optResult;
  const curActive = res?.currentActive ?? findActiveCombos(config.hive);
  const optActive = res?.optimizedActive ?? curActive;
  const swaps = res?.swaps ?? [];
  const rows = getActiveRowCount(config.hive);

  statusWrap.innerHTML = optRunning
    ? '<span class="badge accent">Optimizing...</span>'
    : res
      ? `<span class="badge">${res.elapsedMs}ms</span>`
      : '';

  const profEl = appRoot.querySelector('#an-profile-summary');
  if (profEl) {
    const allPresets = [...BUILTIN_PRESETS, ...config.customPresets];
    const presetLabel = allPresets.find((p) => p.id === config.presetId)?.name || 'Custom Weights';
    profEl.innerHTML = `Profile: <strong>${escapeHtml(presetLabel)}</strong> — ${escapeHtml(formatWeightSummary(config.weights))}`;
  }

  kpis.innerHTML = renderKpiBoxesHtml(res, curActive.length, optActive.length);

  const stepBtn = appRoot.querySelector('#bm-step') as HTMLButtonElement | null;
  if (stepBtn) {
    stepBtn.disabled = swaps.length === 0;
    stepBtn.textContent = `Swap Steps (${swaps.length})`;
  }
  const nmTabBtn = appRoot.querySelector('[data-tab="nearmiss"]');
  if (nmTabBtn) {
    nmTabBtn.textContent = `Almost There (${res?.nearMisses.length ?? 0})`;
  }

  // Re-render SVG board only (leaves sliders untouched!)
  let boardHive = config.hive;
  let boardActive: readonly ActiveComboPlacement[] = curActive;
  let highlightSwap: { fromIdx: number; toIdx: number } | null = null;
  let boardEditable = false;
  if (boardPreview === 'optimized' && res) {
    boardHive = res.optimizedHive;
    boardActive = optActive;
  } else if (boardPreview === 'step' && res && swaps.length > 0) {
    const idx = Math.max(0, Math.min(swaps.length - 1, activeSwapStepIdx));
    activeSwapStepIdx = idx;
    boardHive = buildHiveAfterNSteps(config.hive, swaps, idx);
    boardActive = findActiveCombos(boardHive);
    highlightSwap = { fromIdx: swaps[idx].fromIdx, toIdx: swaps[idx].toIdx };
  } else {
    boardEditable = true;
  }
  boardWrap.innerHTML = renderHexBoardSvg({
    hive: boardHive,
    activeCombos: boardActive,
    rows,
    highlightSwap,
    interactive: boardEditable,
  });

  // Update tab body ONLY if not actively interacting with weights/combos inputs!
  const tabBody = appRoot.querySelector('#an-tab-body') as HTMLElement | null;
  if (tabBody && analyzeTab === 'plan') {
    renderPlanTab(tabBody, res);
  } else if (tabBody && analyzeTab === 'nearmiss') {
    renderNearMissTab(tabBody, res);
  }
  return true;
}

function scheduleOptimization(immediate = false, preserveDom = false): void {
  if (optDebounceTimer !== null) {
    window.clearTimeout(optDebounceTimer);
    optDebounceTimer = null;
  }
  const run = async () => {
    optRunning = true;
    optError = null;
    if (!preserveDom || !patchAnalyzeLiveUi()) render();
    try {
      const { runOptimizationAsync } = await import('./solver/client');
      const res = await runOptimizationAsync({
        hive: cloneHive(config.hive),
        weights: { ...config.weights },
        pinnedIds: [...config.pinnedIds],
        bannedIds: [...config.bannedIds],
        maxSwaps: config.maxSwaps,
      });
      optResult = res;
      optRunning = false;
      activeSwapStepIdx = 0;
      if (res.swaps.length === 0 && boardPreview === 'step') {
        boardPreview = 'current';
      }
      if (!preserveDom || !patchAnalyzeLiveUi()) render();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      optRunning = false;
      optError = err instanceof Error ? err.message : 'Optimization error';
      render();
    }
  };

  if (immediate) {
    void run();
  } else {
    optDebounceTimer = window.setTimeout(() => void run(), 180);
  }
}

function persistAndReanalyze(immediate = false, preserveDom = false): void {
  saveConfigToCookie(config);
  if (currentView === 'analyze') {
    scheduleOptimization(immediate, preserveDom);
  } else {
    render();
  }
}

/**
 * Builds a realistic sample 35-bee mixed/blue hive so new visitors can test Analyze in 1 click!
 */
function buildSampleHive(): HiveState {
  const h = createEmptyHive(7);
  const layout: [number, number, string, boolean, number][] = [
    [1, 1, 'Baby', true, 0], [2, 1, 'Frosty', false, 0], [3, 1, 'Diamond', true, 0], [4, 1, 'Diamond', false, 0], [5, 1, 'Music', true, 0],
    [1, 2, 'Bumble', true, 0], [2, 2, 'Music', true, 0], [3, 2, 'Honey', true, 0], [4, 2, 'Bubble', true, 0], [5, 2, 'Buoyant', true, 0],
    [1, 3, 'Cool', true, 0], [2, 3, 'Bucko', true, 0], [3, 3, 'Tadpole', true, 0], [4, 3, 'Bubble', false, 0], [5, 3, 'Ninja', true, 0],
    [1, 4, 'Looker', true, 0], [2, 4, 'Cobalt', true, 0], [3, 4, 'Buoyant', true, 0], [4, 4, 'Commander', true, 0], [5, 4, 'Lion', true, 0],
    [1, 5, 'Tabby', true, 0], [2, 5, 'Gummy', true, 0], [3, 5, 'Tadpole', true, 0], [4, 5, 'Stubborn', true, 0], [5, 5, 'Exhausted', true, 0],
    [1, 6, 'Bear', true, 0], [2, 6, 'Fuzzy', true, 0], [3, 6, 'Shocked', true, 0], [4, 6, 'Basic', true, 0], [5, 6, 'Bomber', true, 0],
    [1, 7, 'Vicious', true, 2], [2, 7, 'Photon', true, 0], [3, 7, 'Demo', true, 0], [4, 7, 'Hasty', true, 0], [5, 7, 'Shy', true, 0],
  ];
  for (const [c, r, name, g, m] of layout) {
    const b = BEE_BY_NAME[name.toLowerCase()];
    if (b) {
      h.slots[slotIndex(c, r)] = { beeId: b.id, gifted: g, mutationId: m, unlocked: true };
    }
  }
  return h;
}

function buildHiveAfterNSteps(base: HiveState, swaps: readonly SwapStep[], stepCount: number): HiveState {
  const h = cloneHive(base);
  const limit = Math.min(stepCount, swaps.length);
  for (let i = 0; i < limit; i++) {
    const st = swaps[i];
    const a = h.slots[st.fromIdx];
    const b = h.slots[st.toIdx];
    h.slots[st.fromIdx] = { ...b, unlocked: a.unlocked };
    h.slots[st.toIdx] = { ...a, unlocked: b.unlocked };
  }
  return h;
}

function renderTopbarHtml(): string {
  const bees = countBees(config.hive);
  return `
    <header class="topbar">
      <div class="brand" id="nav-home" data-tip="BSS Hive Combo Optimizer (bsscombo.volli.page)">
        <img src="/favicon.svg" alt="BSS Combos icon" />
        <span>BSS Combo Util</span>
        ${bees > 0 ? `<span class="badge">${bees} bees</span>` : ''}
      </div>
      <div class="nav-actions">
        <button type="button" class="small${currentView === 'analyze' ? ' active' : ''}" id="nav-analyze"${bees === 0 ? ' disabled' : ''}>Analyze</button>
        <button type="button" class="small" id="nav-scan">Scan Screenshot</button>
        <button type="button" class="small" id="nav-io" data-tip="Copy or paste your compact BSS1 hive & weights code (<= 2000 chars for Discord).">Import / Export</button>
        <button type="button" class="small ghost" id="nav-feedback">Feedback</button>
      </div>
    </header>
  `;
}

function renderFooterHtml(): string {
  return `
    <footer class="footer">
      <div class="footer-links">
        <a href="${GITHUB_REPO_URL}" target="_blank" rel="noopener noreferrer">GitHub Repo</a>
        <a href="${BSS_WIKI_URL}" target="_blank" rel="noopener noreferrer">BSS Wiki — Hive Combos</a>
        <button type="button" class="small ghost" id="ft-feedback">Send Feedback</button>
        <button type="button" class="small ghost" id="ft-privacy">Cookies &amp; Privacy</button>
      </div>
      <div>
        No ads or trackers — saved only in a functional cookie on your device.
      </div>
    </footer>
  `;
}

function renderStartView(main: HTMLElement): void {
  const hasBees = countBees(config.hive) > 0;
  main.innerHTML = `
    <div class="hero-grid">
      <div class="card">
        <h1 style="margin:0 0 6px;font-size:20px">Bee Swarm Simulator — Hive Combo Optimizer</h1>
        <p class="muted" style="margin:0 0 12px">
          Slot-Swappers are expensive. Upload a screenshot of your hive (or build it manually), pick your buff weights, and get the exact <strong>minimum Slot-Swapper plan</strong> to maximize your active Hive Combos.
        </p>

        <div class="dropzone" id="st-dropzone" tabindex="0" role="button" aria-label="Upload Hive Screenshot">
          <input type="file" id="st-file" accept="image/*" class="sr-only" />
          <h2>${cvLoadingMsg ? escapeHtml(cvLoadingMsg) : 'Drop, Paste (Ctrl+V), or Click to Upload Hive Screenshot'}</h2>
          <p>Runs 100% locally in your browser — screenshots never leave your device and are freed from memory right after verification.</p>
          <p style="font-size:12px">Tip: Works best with a clear front view of your hive (any hive skin, yellow/blue/black, stickers OK!).</p>
        </div>

        <div class="btn-row" style="margin-top:12px">
          ${hasBees ? `<button type="button" class="primary" id="st-resume">Resume Saved Hive (${countBees(config.hive)} bees) →</button>` : ''}
          <button type="button" id="st-blank">Create Hive Manually</button>
          <button type="button" id="st-sample" data-tip="Loads a sample 35-bee hive so you can try the Slot-Swapper optimizer immediately.">Try Sample Hive</button>
          <button type="button" id="st-import">Import Code</button>
        </div>
      </div>

      <div class="card">
        <h2 class="card-title" style="margin-bottom:8px">How it works</h2>
        <ol style="margin:0;padding-left:18px;display:flex;flex-direction:column;gap:8px;color:var(--muted)">
          <li><strong style="color:var(--text)">Scan or Build:</strong> Client-side vision detects your 5-column hex hive, bee types, Gifted rings, and colored mutation levels — then lets you verify every slot before freeing image memory.</li>
          <li><strong style="color:var(--text)">Weight Your Buffs:</strong> Choose a built-in preset (Blue / Red / White / Mixed / Attack / Max Combos) or set custom buff weights and pin/ban combos.</li>
          <li><strong style="color:var(--text)">Minimize Slot-Swappers:</strong> A background Web Worker packs disjoint combos across your exact unlocked slots and emits step-by-step swaps within your swap budget — then terminates immediately to stay ultra-lightweight.</li>
        </ol>
      </div>
    </div>
  `;

  const fileInput = main.querySelector('#st-file') as HTMLInputElement;
  const dz = main.querySelector('#st-dropzone') as HTMLElement;

  dz.addEventListener('click', () => fileInput.click());
  dz.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      fileInput.click();
    }
  });
  dz.addEventListener('dragover', (e) => {
    e.preventDefault();
    dz.classList.add('dragover');
  });
  dz.addEventListener('dragleave', () => dz.classList.remove('dragover'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('dragover');
    const f = e.dataTransfer?.files?.[0];
    if (f && f.type.startsWith('image/')) void handleScreenshotFile(f);
  });
  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    if (f) void handleScreenshotFile(f);
  });

  main.querySelector('#st-resume')?.addEventListener('click', () => {
    currentView = 'analyze';
    scheduleOptimization(true);
  });

  main.querySelector('#st-blank')?.addEventListener('click', () => {
    config.hive = createEmptyHive(5);
    saveConfigToCookie(config);
    currentView = 'analyze';
    boardPreview = 'current';
    scheduleOptimization(true);
  });

  main.querySelector('#st-sample')?.addEventListener('click', () => {
    config.hive = buildSampleHive();
    config.presetId = 'blue';
    config.weights = { ...BUILTIN_PRESET_MAP.blue.weights };
    saveConfigToCookie(config);
    currentView = 'analyze';
    boardPreview = 'optimized';
    scheduleOptimization(true);
  });

  main.querySelector('#st-import')?.addEventListener('click', () => openIo());
}

function renderKpiBoxesHtml(
  res: OptimizationResult | null,
  curCount: number,
  optCount: number,
): string {
  return `
    <div class="kpi-box" data-tip="Weighted score of combos currently active in your hive.">
      <div class="kpi-label">Current Score</div>
      <div class="kpi-val">${res ? res.currentScore.toFixed(1) : '—'}</div>
      <div class="muted" style="font-size:11px">${curCount} combo${curCount === 1 ? '' : 's'}</div>
    </div>
    <div class="kpi-box" data-tip="Weighted score after applying the recommended Slot-Swapper plan.">
      <div class="kpi-label">Optimized Score</div>
      <div class="kpi-val" style="color:var(--green)">${res ? res.optimizedScore.toFixed(1) : '—'}</div>
      <div class="muted" style="font-size:11px">${optCount} combo${optCount === 1 ? '' : 's'}</div>
    </div>
    <div class="kpi-box" data-tip="Net weighted score gained from rearranging your existing bees.">
      <div class="kpi-label">Score Gain</div>
      <div class="kpi-val" style="color:${res && res.scoreDelta > 0 ? 'var(--accent)' : 'var(--muted)'}">
        ${res ? `${res.scoreDelta >= 0 ? '+' : ''}${res.scoreDelta.toFixed(1)}` : '—'}
      </div>
      <div class="muted" style="font-size:11px">${res && res.swaps.length > 0 ? `+${(res.scoreDelta / res.swaps.length).toFixed(1)} / swap` : 'Already optimal'}</div>
    </div>
    <div class="kpi-box" data-tip="Minimum exact Slot-Swappers needed to reach the recommended layout.">
      <div class="kpi-label">Slot-Swappers</div>
      <div class="kpi-val">${res ? res.swaps.length : '—'}</div>
      <div class="muted" style="font-size:11px">${config.maxSwaps === 0 ? 'Min swaps' : `Budget ≤ ${config.maxSwaps}`}</div>
    </div>
  `;
}

function renderAnalyzeView(main: HTMLElement): void {
  const res = optResult;
  const curActive = res?.currentActive ?? findActiveCombos(config.hive);
  const optActive = res?.optimizedActive ?? curActive;
  const swaps = res?.swaps ?? [];
  const rows = getActiveRowCount(config.hive);

  // Determine which hive state & active combos to draw on the left hex board
  let boardHive = config.hive;
  let boardActive: readonly ActiveComboPlacement[] = curActive;
  let highlightSwap: { fromIdx: number; toIdx: number } | null = null;
  let boardEditable = false;

  if (boardPreview === 'optimized' && res) {
    boardHive = res.optimizedHive;
    boardActive = optActive;
  } else if (boardPreview === 'step' && res && swaps.length > 0) {
    const idx = Math.max(0, Math.min(swaps.length - 1, activeSwapStepIdx));
    activeSwapStepIdx = idx;
    boardHive = buildHiveAfterNSteps(config.hive, swaps, idx);
    boardActive = findActiveCombos(boardHive);
    highlightSwap = { fromIdx: swaps[idx].fromIdx, toIdx: swaps[idx].toIdx };
  } else {
    boardHive = config.hive;
    boardActive = curActive;
    boardEditable = true;
  }

  const allPresets = [...BUILTIN_PRESETS, ...config.customPresets];
  const presetLabel = allPresets.find((p) => p.id === config.presetId)?.name || 'Custom Weights';

  main.innerHTML = `
    <div class="split-layout">
      <!-- Left Column: Interactive Hive Grid -->
      <div class="card">
        <div class="card-header">
          <strong class="card-title">
            Hive Grid
            ${tipButtonHtml('Switch between your Current Hive (click any slot to edit!), the Recommended Optimal Hive, or Step-by-Step Slot-Swapper playback.')}
          </strong>
          <div class="btn-row">
            <label style="font-size:12px;color:var(--muted)">Rows:
              <select id="an-rows" style="min-height:26px;padding:2px 6px">
                ${[5, 6, 7, 8, 9, 10].map((rv) => `<option value="${rv}"${rv === rows ? ' selected' : ''}>${rv}</option>`).join('')}
              </select>
            </label>
          </div>
        </div>

        <div class="btn-row" style="margin-bottom:8px">
          <button type="button" class="small${boardPreview === 'optimized' ? ' active' : ''}" id="bm-opt">Recommended</button>
          <button type="button" class="small${boardPreview === 'current' ? ' active' : ''}" id="bm-cur">Current (Edit)</button>
          <button type="button" class="small${boardPreview === 'step' ? ' active' : ''}" id="bm-step"${swaps.length === 0 ? ' disabled' : ''}>Swap Steps (${swaps.length})</button>
        </div>

        ${
          boardPreview === 'step' && swaps.length > 0
            ? `<div class="banner" style="padding:6px 8px;font-size:12px">
                <button type="button" class="small" id="st-prev"${activeSwapStepIdx <= 0 ? ' disabled' : ''}>← Prev</button>
                <span>Step <strong>${activeSwapStepIdx + 1}/${swaps.length}</strong></span>
                <button type="button" class="small" id="st-next"${activeSwapStepIdx >= swaps.length - 1 ? ' disabled' : ''}>Next →</button>
              </div>`
            : ''
        }

        <div class="hex-board-wrap">
          <div id="an-board" style="width:100%;display:flex;justify-content:center">
            ${renderHexBoardSvg({
              hive: boardHive,
              activeCombos: boardActive,
              rows,
              highlightSwap,
              interactive: boardEditable,
            })}
          </div>
          <div class="muted" style="font-size:11px;text-align:center">
            ${
              boardEditable
                ? 'Click any hex slot to change bee, Gifted ★, or Mutation.'
                : 'Switch to "Current (Edit)" to modify your hive, or click "Apply Swaps" once done in-game.'
            }
          </div>
          ${
            res && res.swaps.length > 0 && boardPreview !== 'current'
              ? `<button type="button" class="small" id="an-apply-swaps" data-tip="Updates your saved Current Hive to match the optimized layout (useful after you perform the swaps in Roblox!).">Mark Swaps Done (Update Current Hive)</button>`
              : ''
          }
        </div>
      </div>

      <!-- Right Column: Controls, KPIs & Tabs -->
      <div>
        <div class="card">
          <div class="card-header">
            <div>
              <strong class="card-title">
                Slot-Swapper Optimizer
                ${tipButtonHtml('Finds the highest-scoring non-overlapping Hive Combos using ONLY bees already in your hive, while minimizing expensive Slot-Swappers.')}
              </strong>
              <div class="muted" id="an-profile-summary" style="font-size:12px">
                Profile: <strong>${escapeHtml(presetLabel)}</strong> — ${escapeHtml(formatWeightSummary(config.weights))}
              </div>
            </div>
            <div class="btn-row" id="an-opt-status">
              ${optRunning ? '<span class="badge accent">Optimizing...</span>' : res ? `<span class="badge">${res.elapsedMs}ms</span>` : ''}
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;padding:8px 10px;background:var(--bg);border:1px solid var(--border);border-radius:6px">
            <label style="font-size:12px;display:inline-flex;align-items:center;gap:6px;white-space:nowrap">
              <strong>Max Slot-Swappers:</strong>
              ${tipButtonHtml('Set a budget (1–20 swaps) to find the highest gain you can afford right now, or Unlimited (0) for the overall endgame optimum.')}
            </label>
            <input type="range" id="an-budget" min="0" max="20" step="1" value="${config.maxSwaps}" style="flex:1;min-width:130px;accent-color:var(--accent)" />
            <span class="badge accent" id="an-budget-lbl" style="min-width:86px;justify-content:center">${config.maxSwaps === 0 ? 'Unlimited' : `≤ ${config.maxSwaps} swap${config.maxSwaps === 1 ? '' : 's'}`}</span>
          </div>

          ${rowNotice ? `<div class="banner warn"><span>${escapeHtml(rowNotice)}</span><button type="button" class="small ghost" id="an-dismiss-notice">✕</button></div>` : ''}
          ${optError ? `<div class="banner warn">${escapeHtml(optError)}</div>` : ''}

          <div class="kpi-row" id="an-kpis">
            ${renderKpiBoxesHtml(res, curActive.length, optActive.length)}
          </div>

          <div class="tabs" id="an-tabs">
            <button type="button" class="tab-btn${analyzeTab === 'plan' ? ' active' : ''}" data-tab="plan">Plan &amp; Active Combos</button>
            <button type="button" class="tab-btn${analyzeTab === 'weights' ? ' active' : ''}" data-tab="weights">Buff Weights &amp; Presets</button>
            <button type="button" class="tab-btn${analyzeTab === 'nearmiss' ? ' active' : ''}" data-tab="nearmiss">Almost There (${res?.nearMisses.length ?? 0})</button>
            <button type="button" class="tab-btn${analyzeTab === 'combos' ? ' active' : ''}" data-tab="combos">All 204 Combos / Pin &amp; Ban</button>
          </div>

          <div id="an-tab-body"></div>
        </div>
      </div>
    </div>
  `;

  // Render active tab body
  const tabBody = main.querySelector('#an-tab-body') as HTMLElement;
  if (analyzeTab === 'plan') {
    renderPlanTab(tabBody, res);
  } else if (analyzeTab === 'weights') {
    renderWeightsEditor(
      tabBody,
      config,
      {
        onSelectPreset: (preset: WeightPreset) => {
          config.presetId = preset.id;
          config.weights = { ...preset.weights };
          persistAndReanalyze(true, false);
        },
        onWeightChange: (key: WeightKey, value: number) => {
          config.weights[key] = value;
          config.presetId = 'custom';
          persistAndReanalyze(false, true);
        },
        onSaveCustomPreset: (name: string) => {
          const id = 'cust_' + Date.now().toString(36);
          const preset: WeightPreset = {
            id,
            name,
            description: 'Custom saved preset',
            weights: { ...config.weights },
          };
          config.customPresets = [preset, ...config.customPresets.filter((p) => p.name !== name)].slice(0, 8);
          config.presetId = id;
          persistAndReanalyze(false, false);
        },
        onDeleteCustomPreset: (id: string) => {
          config.customPresets = config.customPresets.filter((p) => p.id !== id);
          config.presetId = 'custom';
          persistAndReanalyze(false, false);
        },
        onTogglePin: () => {},
        onToggleBan: () => {},
      },
      openWeightCategories,
    );
  } else if (analyzeTab === 'nearmiss') {
    renderNearMissTab(tabBody, res);
  } else if (analyzeTab === 'combos') {
    const actIds = new Set((res?.optimizedActive ?? curActive).map((a) => a.combo.id));
    renderComboBrowser(tabBody, config, actIds, {
      onTogglePin: (cid) => {
        if (config.pinnedIds.includes(cid)) {
          config.pinnedIds = config.pinnedIds.filter((x) => x !== cid);
        } else {
          config.pinnedIds = [...config.pinnedIds, cid];
          config.bannedIds = config.bannedIds.filter((x) => x !== cid);
        }
        persistAndReanalyze(true);
      },
      onToggleBan: (cid) => {
        if (config.bannedIds.includes(cid)) {
          config.bannedIds = config.bannedIds.filter((x) => x !== cid);
        } else {
          config.bannedIds = [...config.bannedIds, cid];
          config.pinnedIds = config.pinnedIds.filter((x) => x !== cid);
        }
        persistAndReanalyze(true);
      },
    });
  }

  // Bind Analyze controls
  main.querySelector('#bm-opt')?.addEventListener('click', () => {
    boardPreview = 'optimized';
    render();
  });
  main.querySelector('#bm-cur')?.addEventListener('click', () => {
    boardPreview = 'current';
    render();
  });
  main.querySelector('#bm-step')?.addEventListener('click', () => {
    boardPreview = 'step';
    render();
  });
  main.querySelector('#st-prev')?.addEventListener('click', () => {
    activeSwapStepIdx = Math.max(0, activeSwapStepIdx - 1);
    render();
  });
  main.querySelector('#st-next')?.addEventListener('click', () => {
    activeSwapStepIdx = Math.min(swaps.length - 1, activeSwapStepIdx + 1);
    render();
  });

  main.querySelector('#an-apply-swaps')?.addEventListener('click', () => {
    if (!optResult) return;
    config.hive = cloneHive(optResult.optimizedHive);
    boardPreview = 'current';
    persistAndReanalyze(true);
  });

  main.querySelector('#an-rows')?.addEventListener('change', (e) => {
    const newRows = Number((e.target as HTMLSelectElement).value);
    let blockedBees = 0;
    for (let r = 1; r <= 10; r++) {
      for (let c = 1; c <= HIVE_COLS; c++) {
        const s = config.hive.slots[slotIndex(c, r)];
        if (r <= newRows) {
          s.unlocked = true;
        } else if (s.beeId === 0) {
          s.unlocked = false;
        } else {
          blockedBees++;
        }
      }
    }
    rowNotice =
      blockedBees > 0
        ? `Kept higher row visible because ${blockedBees} bee${blockedBees === 1 ? ' is' : 's are'} still placed above row ${newRows}. Clear those slots in "Current (Edit)" first to shrink.`
        : null;
    persistAndReanalyze(true);
  });

  main.querySelector('#an-dismiss-notice')?.addEventListener('click', () => {
    rowNotice = null;
    render();
  });

  const budgetSlider = main.querySelector('#an-budget') as HTMLInputElement | null;
  const budgetLbl = main.querySelector('#an-budget-lbl') as HTMLElement | null;
  budgetSlider?.addEventListener('input', () => {
    const v = Number(budgetSlider.value);
    config.maxSwaps = v;
    if (budgetLbl) budgetLbl.textContent = v === 0 ? 'Unlimited' : `≤ ${v} swap${v === 1 ? '' : 's'}`;
    persistAndReanalyze(false, true);
  });

  main.querySelector('#an-tabs')?.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest('[data-tab]') as HTMLElement | null;
    if (!btn?.dataset.tab) return;
    analyzeTab = btn.dataset.tab as AnalyzeTab;
    render();
  });

  if (boardEditable) {
    main.querySelector('#an-board')?.addEventListener('click', (e) => {
      const g = (e.target as Element).closest('[data-slot-idx]') as HTMLElement | null;
      if (!g) return;
      const idx = Number(g.dataset.slotIdx);
      openBeePickerModal({
        slotIdx: idx,
        current: config.hive.slots[idx],
        onSave: (next) => {
          config.hive.slots[idx] = next;
          persistAndReanalyze(true);
        },
        onClose: () => {},
      });
    });
  }
}

function renderPlanTab(container: HTMLElement, res: OptimizationResult | null): void {
  if (!res) {
    container.innerHTML = `<p class="muted">Running optimizer...</p>`;
    return;
  }

  const statEntries = Object.entries(res.optimizedStats)
    .filter(([, v]) => v !== undefined && v !== 0)
    .sort((a, b) => Math.abs(b[1] || 0) - Math.abs(a[1] || 0));

  const swapsHtml =
    res.swaps.length === 0
      ? `<p class="muted" style="margin:6px 0">No beneficial swaps found within the current weights &amp; budget — your hive is already optimal!</p>`
      : `<div class="combo-list" id="plan-swaps">${res.swaps
          .map((st, idx) => {
            const isSel = boardPreview === 'step' && activeSwapStepIdx === idx;
            return `
              <div class="swap-step${isSel ? ' active' : ''}" data-swap-idx="${idx}" data-tip="Click to preview Swap #${idx + 1} highlighted on the hive grid.">
                <div>
                  <span class="badge accent" style="margin-right:6px">#${idx + 1}</span>
                  <strong>${escapeHtml(formatSlotLabel(st.fromSlot, st.fromC, st.fromR))}</strong>
                  <span class="muted">(${st.fromC},${st.fromR})</span>
                  <span style="margin:0 5px;color:var(--accent)">↔</span>
                  <strong>${escapeHtml(formatSlotLabel(st.toSlot, st.toC, st.toR))}</strong>
                  <span class="muted">(${st.toC},${st.toR})</span>
                </div>
                <span class="muted" style="font-size:11px">Preview</span>
              </div>
            `;
          })
          .join('')}</div>`;

  const combosToShow = res.optimizedActive;
  const currentIds = new Set(res.currentActive.map((a) => a.combo.id));
  const combosHtml =
    combosToShow.length === 0
      ? `<p class="muted">No active combos yet. Add more bees or adjust weights/budget!</p>`
      : `<div class="combo-list">${combosToShow
          .map((act) => {
            const bd = explainComboScore(act.combo, config.weights);
            const isNew = !currentIds.has(act.combo.id);
            const tip =
              bd.parts.length > 0
                ? bd.parts
                    .map((p) => `• ${p.label}: ${p.statVal} × ${p.weight} = ${p.contribution >= 0 ? '+' : ''}${p.contribution}`)
                    .join('\n')
                : '0 pts';
            return `
              <div class="combo-item" style="border-left-color:${act.combo.color}">
                <div style="display:flex;gap:10px;align-items:flex-start;flex:1">
                  ${renderMiniComboSvg(act.combo)}
                  <div>
                    <div class="combo-item-title">
                      <span>${escapeHtml(act.combo.name)}</span>
                      ${isNew ? '<span class="badge good">NEW</span>' : '<span class="badge">Kept</span>'}
                      <span class="badge" data-tip="${escapeAttr(tip)}">${bd.total >= 0 ? '+' : ''}${bd.total.toFixed(1)} pts</span>
                    </div>
                    <div class="combo-item-effects">${act.combo.effects.map(escapeHtml).join(' • ')}</div>
                    ${act.combo.mutId ? `<div class="combo-item-meta">Requires ${escapeHtml(MUTATION_BY_ID[act.combo.mutId]?.name || '')} mutation</div>` : ''}
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}</div>`;

  container.innerHTML = `
    <div style="margin-bottom:14px">
      <h3 class="card-title" style="font-size:14px;margin-bottom:6px">
        Slot-Swapper Plan (${res.swaps.length} swap${res.swaps.length === 1 ? '' : 's'})
        ${tipButtonHtml('Execute these swaps in order using Slot-Swappers in Bee Swarm Simulator. Coordinates are (Column 1–5 left-to-right, Row 1–10 bottom-to-top).')}
      </h3>
      ${swapsHtml}
    </div>

    ${
      statEntries.length > 0
        ? `<div style="margin-bottom:14px">
            <h3 class="card-title" style="font-size:14px;margin-bottom:6px">Total Optimized Buff Summary</h3>
            <div class="btn-row">
              ${statEntries
                .map(([k, v]) => {
                  const meta = STAT_META_BY_KEY[k as StatKey];
                  return `<span class="badge" data-tip="${escapeAttr(meta?.tip || '')}">${escapeHtml(meta?.label || k)}: <strong>${(v || 0) >= 0 ? '+' : ''}${v}</strong></span>`;
                })
                .join('')}
            </div>
          </div>`
        : ''
    }

    <div>
      <h3 class="card-title" style="font-size:14px;margin-bottom:6px">Active Combos in Recommended Hive (${combosToShow.length})</h3>
      ${combosHtml}
    </div>
  `;

  container.querySelector('#plan-swaps')?.addEventListener('click', (e) => {
    const el = (e.target as Element).closest('[data-swap-idx]') as HTMLElement | null;
    if (!el) return;
    activeSwapStepIdx = Number(el.dataset.swapIdx || 0);
    boardPreview = 'step';
    render();
  });
}

function renderNearMissTab(container: HTMLElement, res: OptimizationResult | null): void {
  if (!res || res.nearMisses.length === 0) {
    container.innerHTML = `<p class="muted">No near-miss suggestions for the current hive and weights.</p>`;
    return;
  }

  container.innerHTML = `
    <p class="muted" style="margin-top:0;font-size:12px">
      High-value combos you are <strong>0 or 1 step away</strong> from unlocking (by swapping, gifting, mutating, or adding 1 bee):
    </p>
    <div class="combo-list">
      ${res.nearMisses
        .map((nm) => {
          const badgeCls = nm.kind === 'ready' ? 'good' : nm.kind === 'upgrade' ? 'accent' : 'warn';
          const badgeTxt = nm.kind === 'ready' ? 'Ready' : nm.kind === 'upgrade' ? '1 Upgrade' : '1 Bee Away';
          return `
            <div class="combo-item" style="border-left-color:${nm.combo.color}">
              <div style="display:flex;gap:10px;align-items:flex-start;flex:1">
                ${renderMiniComboSvg(nm.combo)}
                <div>
                  <div class="combo-item-title">
                    <span>${escapeHtml(nm.combo.name)}</span>
                    <span class="badge ${badgeCls}">${badgeTxt}</span>
                    <span class="badge">+${nm.score.toFixed(1)} pts</span>
                  </div>
                  <div class="combo-item-effects">${nm.combo.effects.map(escapeHtml).join(' • ')}</div>
                  <div class="combo-item-meta">${escapeHtml(nm.missingSummary)}</div>
                </div>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function openIo(): void {
  openImportExportModal(config, (decoded) => {
    config.hive = decoded.hive;
    config.presetId = decoded.presetId;
    config.weights = decoded.weights;
    config.pinnedIds = decoded.pinnedIds;
    config.bannedIds = decoded.bannedIds;
    config.maxSwaps = decoded.maxSwaps;
    saveConfigToCookie(config);
    currentView = 'analyze';
    boardPreview = 'optimized';
    scheduleOptimization(true);
  });
}

function render(): void {
  appRoot.innerHTML = `
    <div class="app-shell">
      ${renderTopbarHtml()}
      <main class="main-container" id="main-slot"></main>
      ${renderFooterHtml()}
    </div>
  `;

  const main = appRoot.querySelector('#main-slot') as HTMLElement;

  if (currentView === 'start') {
    renderStartView(main);
  } else if (currentView === 'verify' && activeVerifyBitmap && activeDetection) {
    activeVerifyCleanup = mountVerifyView(main, {
      imageBitmap: activeVerifyBitmap,
      detection: activeDetection,
      onRescan: async (manual) => {
        const myGen = scanGeneration;
        const bmp = activeVerifyBitmap;
        if (!bmp) return activeDetection!;
        const cv = await import('./cv/hiveDetector');
        const det = await cv.detectHiveFromImage(bmp, { manualCorners: manual });
        if (myGen === scanGeneration) {
          activeDetection = det;
        }
        return det;
      },
      onConfirm: async (verifiedHive) => {
        config.hive = verifiedHive;
        saveConfigToCookie(config);
        await releaseCvMemory();
        currentView = 'analyze';
        boardPreview = 'optimized';
        scheduleOptimization(true);
      },
      onCancel: async () => {
        await releaseCvMemory();
        currentView = countBees(config.hive) > 0 ? 'analyze' : 'start';
        render();
      },
    });
  } else {
    renderAnalyzeView(main);
  }

  // Bind global topbar & footer actions
  appRoot.querySelector('#nav-home')?.addEventListener('click', async () => {
    await releaseCvMemory();
    currentView = 'start';
    render();
  });
  appRoot.querySelector('#nav-analyze')?.addEventListener('click', async () => {
    await releaseCvMemory();
    currentView = 'analyze';
    scheduleOptimization(true);
  });
  // Synchronous file picker open inside user gesture (works on iOS Safari!)
  appRoot.querySelector('#nav-scan')?.addEventListener('click', () => {
    globalFileInput.click();
  });
  appRoot.querySelector('#nav-io')?.addEventListener('click', () => openIo());

  const openFb = () => openFeedbackModal(config);
  appRoot.querySelector('#nav-feedback')?.addEventListener('click', openFb);
  appRoot.querySelector('#ft-feedback')?.addEventListener('click', openFb);

  appRoot.querySelector('#ft-privacy')?.addEventListener('click', () => {
    openPrivacyModal(async () => {
      clearSavedCookies();
      await releaseCvMemory();
      config = createDefaultConfig();
      optResult = null;
      currentView = 'start';
      render();
    });
  });
}

// Global Ctrl+V clipboard screenshot paste!
window.addEventListener('paste', (e) => {
  if (currentView !== 'start') return;
  const items = e.clipboardData?.items;
  if (!items) return;
  for (const item of items) {
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        void handleScreenshotFile(file);
        break;
      }
    }
  }
});

initTooltips();
render();
if (currentView === 'analyze') {
  scheduleOptimization(true);
}
