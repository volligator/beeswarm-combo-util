import {
  BUILTIN_PRESETS,
  explainComboScore,
  scoreCombo,
  STAT_CATEGORIES,
  STAT_META,
  type StatCategory,
  type WeightKey,
  type WeightPreset,
  type WeightVector,
} from '../data/stats';
import { COMBOS } from '../data/combos';
import { BEE_BY_ID, MUTATION_BY_ID } from '../data/bees';
import type { UserConfig } from '../core/storage';
import { renderMiniComboSvg } from './hexBoard';
import { escapeAttr, escapeHtml, tipButtonHtml } from './tooltip';

export interface WeightsPanelCallbacks {
  onSelectPreset: (preset: WeightPreset) => void;
  onWeightChange: (key: WeightKey, value: number) => void;
  onSaveCustomPreset: (name: string) => void;
  onDeleteCustomPreset: (id: string) => void;
  onTogglePin: (comboId: string) => void;
  onToggleBan: (comboId: string) => void;
}

export function renderWeightsEditor(
  container: HTMLElement,
  config: UserConfig,
  cb: WeightsPanelCallbacks,
  openCategories: Set<StatCategory>,
): void {
  const allPresets: WeightPreset[] = [...BUILTIN_PRESETS, ...config.customPresets];
  const activePreset = allPresets.find((p) => p.id === config.presetId);

  container.innerHTML = `
    <div style="margin-bottom:10px">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;flex-wrap:wrap">
        <strong style="font-size:13px">
          Weight Presets
          ${tipButtonHtml('Pick a hive archetype preset to start quickly, then fine-tune individual buff weights below and save your own custom preset!')}
        </strong>
        <div class="btn-row">
          <button type="button" class="small" id="wp-save-preset">+ Save Current as Preset</button>
          ${activePreset && !activePreset.builtin ? `<button type="button" class="small danger" id="wp-del-preset">Delete "${escapeHtml(activePreset.name)}"</button>` : ''}
        </div>
      </div>

      <div class="preset-pills" id="wp-presets">
        ${allPresets
          .map(
            (p) =>
              `<button type="button" class="small${config.presetId === p.id ? ' active' : ''}" data-preset-id="${escapeAttr(p.id)}" data-tip="${escapeAttr(p.description || 'Custom saved preset')}">${p.builtin ? '' : '★ '}${escapeHtml(p.name)}</button>`,
          )
          .join('')}
      </div>
      ${activePreset?.description ? `<div class="muted" style="font-size:12px">${escapeHtml(activePreset.description)}</div>` : ''}
    </div>

    <div id="wp-cats">
      ${STAT_CATEGORIES.map((cat) => {
        const items = STAT_META.filter((m) => m.category === cat);
        const nonZeroCount = items.filter((m) => (config.weights[m.key] || 0) !== 0).length;
        const isOpen = openCategories.has(cat);
        return `
          <details class="weight-cat" data-cat="${escapeAttr(cat)}"${isOpen ? ' open' : ''}>
            <summary>
              <span>${escapeHtml(cat)}</span>
              <span class="badge" data-cat-badge="${escapeAttr(cat)}">${nonZeroCount} active</span>
            </summary>
            <div class="weight-rows">
              ${items
                .map((m) => {
                  const val = config.weights[m.key] ?? 0;
                  return `
                    <div class="weight-row">
                      <div class="weight-row-top">
                        <span style="display:inline-flex;align-items:center;gap:4px">
                          <strong>${escapeHtml(m.label)}</strong>
                          ${tipButtonHtml(m.tip)}
                        </span>
                        <span class="muted" style="font-size:10px">${escapeHtml(m.unitHint)}</span>
                      </div>
                      <div class="weight-row-ctrl">
                        <input type="range" min="${m.min}" max="${m.max}" step="${m.step}" value="${val}" data-w-range="${m.key}" />
                        <input type="number" min="${m.min * 2}" max="${m.max * 2}" step="${m.step}" value="${val}" data-w-num="${m.key}" />
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </details>
        `;
      }).join('')}
    </div>
  `;

  container.querySelectorAll('details.weight-cat').forEach((det) => {
    det.addEventListener('toggle', () => {
      const cat = (det as HTMLElement).dataset.cat as StatCategory | undefined;
      if (!cat) return;
      if ((det as HTMLDetailsElement).open) openCategories.add(cat);
      else openCategories.delete(cat);
    });
  });

  container.querySelector('#wp-presets')?.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest('[data-preset-id]') as HTMLElement | null;
    if (!btn) return;
    const found = allPresets.find((p) => p.id === btn.dataset.presetId);
    if (found) cb.onSelectPreset(found);
  });

  container.querySelector('#wp-save-preset')?.addEventListener('click', () => {
    const name = window.prompt('Name your custom weight preset (saved in cookie):', 'My Custom Hive');
    if (name && name.trim()) {
      cb.onSaveCustomPreset(name.trim().slice(0, 28));
    }
  });

  container.querySelector('#wp-del-preset')?.addEventListener('click', () => {
    if (activePreset && !activePreset.builtin) {
      cb.onDeleteCustomPreset(activePreset.id);
    }
  });

  const bindWeightInput = (key: WeightKey, val: number) => {
    if (!Number.isFinite(val)) return;
    const range = container.querySelector(`[data-w-range="${key}"]`) as HTMLInputElement | null;
    const num = container.querySelector(`[data-w-num="${key}"]`) as HTMLInputElement | null;
    if (range) range.value = String(val);
    if (num) num.value = String(val);
    // Live-update category active badge without re-rendering accordion
    const meta = STAT_META.find((m) => m.key === key);
    if (meta) {
      const items = STAT_META.filter((m) => m.category === meta.category);
      const nonZero = items.filter((m) => (m.key === key ? val : config.weights[m.key] || 0) !== 0).length;
      const badge = container.querySelector(`[data-cat-badge="${meta.category}"]`);
      if (badge) badge.textContent = `${nonZero} active`;
    }
    cb.onWeightChange(key, val);
  };

  container.querySelectorAll('[data-w-range]').forEach((el) => {
    el.addEventListener('input', () => {
      const inp = el as HTMLInputElement;
      bindWeightInput(inp.dataset.wRange as WeightKey, Number(inp.value));
    });
  });

  container.querySelectorAll('[data-w-num]').forEach((el) => {
    el.addEventListener('change', () => {
      const inp = el as HTMLInputElement;
      bindWeightInput(inp.dataset.wNum as WeightKey, Number(inp.value));
    });
  });
}

export function renderComboBrowser(
  container: HTMLElement,
  config: UserConfig,
  activeComboIds: ReadonlySet<string>,
  cb: Pick<WeightsPanelCallbacks, 'onTogglePin' | 'onToggleBan'>,
): void {
  let query = '';
  let filter: 'all' | 'active' | 'pinned' | 'banned' | 'positive' = 'positive';

  const pinnedSet = new Set(config.pinnedIds);
  const bannedSet = new Set(config.bannedIds);

  const renderList = () => {
    const q = query.trim().toLowerCase();
    const rows = COMBOS.map((c) => {
      const sc = scoreCombo(c, config.weights, bannedSet, pinnedSet);
      const rawSc = scoreCombo(c, config.weights);
      return { combo: c, sc, rawSc };
    })
      .filter(({ combo, rawSc }) => {
        if (filter === 'active' && !activeComboIds.has(combo.id)) return false;
        if (filter === 'pinned' && !pinnedSet.has(combo.id)) return false;
        if (filter === 'banned' && !bannedSet.has(combo.id)) return false;
        if (filter === 'positive' && rawSc <= 0 && !pinnedSet.has(combo.id)) return false;
        if (!q) return true;
        const beeNames = combo.slots.map((s) => BEE_BY_ID[s[0]]?.name.toLowerCase() || '').join(' ');
        const eff = combo.effects.join(' ').toLowerCase();
        return combo.name.toLowerCase().includes(q) || beeNames.includes(q) || eff.includes(q);
      })
      .sort((a, b) => b.sc - a.sc);

    const listEl = container.querySelector('#cb-list') as HTMLElement;
    const countEl = container.querySelector('#cb-count') as HTMLElement;
    countEl.textContent = `${rows.length} of ${COMBOS.length} combos`;

    const slice = rows.slice(0, 60);
    if (slice.length === 0) {
      listEl.innerHTML = `<p class="muted" style="text-align:center;padding:16px">No matching combos.</p>`;
      return;
    }

    listEl.innerHTML =
      slice
        .map(({ combo, rawSc }) => {
          const isPinned = pinnedSet.has(combo.id);
          const isBanned = bannedSet.has(combo.id);
          const isActive = activeComboIds.has(combo.id);
          const breakdown = explainComboScore(combo, config.weights);
          const tipText =
            breakdown.parts.length > 0
              ? `Score breakdown (${rawSc >= 0 ? '+' : ''}${rawSc}):\n` +
                breakdown.parts
                  .map((p) => `• ${p.label}: ${p.statVal} × ${p.weight} = ${p.contribution >= 0 ? '+' : ''}${p.contribution}`)
                  .join('\n')
              : 'Score: 0 (no weighted stats active)';

          const beesText = combo.slots
            .map((s) => `${s[3] ? '★' : ''}${BEE_BY_ID[s[0]]?.name || '?'}`)
            .join(', ');
          const mutText = combo.mutId ? ` • Mutation: ${MUTATION_BY_ID[combo.mutId]?.name}` : '';

          return `
            <div class="combo-item" style="border-left-color:${combo.color}">
              <div style="display:flex;gap:10px;align-items:flex-start;flex:1;min-width:0">
                ${renderMiniComboSvg(combo)}
                <div style="min-width:0;flex:1">
                  <div class="combo-item-title">
                    <span>${escapeHtml(combo.name)}</span>
                    ${isActive ? '<span class="badge good">Active</span>' : ''}
                    ${isPinned ? '<span class="badge accent">Pinned</span>' : ''}
                    ${isBanned ? '<span class="badge bad">Banned</span>' : ''}
                    <span class="badge" data-tip="${escapeAttr(tipText)}">${rawSc >= 0 ? '+' : ''}${rawSc.toFixed(1)} pts</span>
                  </div>
                  <div class="combo-item-effects">${combo.effects.map(escapeHtml).join(' • ')}</div>
                  <div class="combo-item-meta">${escapeHtml(beesText)}${escapeHtml(mutText)}</div>
                </div>
              </div>
              <div class="btn-row" style="flex-shrink:0">
                <button type="button" class="small${isPinned ? ' active' : ''}" data-pin="${combo.id}" data-tip="Pin: strongly prioritize including this combo when possible.">Pin</button>
                <button type="button" class="small${isBanned ? ' danger' : ''}" data-ban="${combo.id}" data-tip="Ban: prevent optimizer from recommending this combo.">Ban</button>
              </div>
            </div>
          `;
        })
        .join('') +
      (rows.length > 60
        ? `<p class="muted" style="text-align:center;font-size:12px">Showing top 60 of ${rows.length} — refine search to filter further.</p>`
        : '');
  };

  container.innerHTML = `
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;align-items:center">
      <input type="search" id="cb-search" placeholder="Search 204 combos by name, bee, or buff..." style="flex:1;min-width:180px" />
      <span id="cb-count" class="badge"></span>
    </div>
    <div class="btn-row" id="cb-filters" style="margin-bottom:8px">
      <button type="button" class="small active" data-f="positive">Weighted (&gt;0)</button>
      <button type="button" class="small" data-f="all">All 204</button>
      <button type="button" class="small" data-f="active">Active (${activeComboIds.size})</button>
      <button type="button" class="small" data-f="pinned">Pinned (${pinnedSet.size})</button>
      <button type="button" class="small" data-f="banned">Banned (${bannedSet.size})</button>
    </div>
    <div class="combo-list" id="cb-list"></div>
  `;

  container.querySelector('#cb-search')?.addEventListener('input', (e) => {
    query = (e.target as HTMLInputElement).value;
    renderList();
  });

  container.querySelector('#cb-filters')?.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest('[data-f]') as HTMLElement | null;
    if (!btn) return;
    filter = btn.dataset.f as typeof filter;
    container.querySelectorAll('#cb-filters [data-f]').forEach((el) => {
      el.classList.toggle('active', (el as HTMLElement).dataset.f === filter);
    });
    renderList();
  });

  container.querySelector('#cb-list')?.addEventListener('click', (e) => {
    const pinBtn = (e.target as Element).closest('[data-pin]') as HTMLElement | null;
    if (pinBtn?.dataset.pin) {
      cb.onTogglePin(pinBtn.dataset.pin);
      return;
    }
    const banBtn = (e.target as Element).closest('[data-ban]') as HTMLElement | null;
    if (banBtn?.dataset.ban) {
      cb.onToggleBan(banBtn.dataset.ban);
    }
  });

  renderList();
}

export function formatWeightSummary(weights: WeightVector): string {
  const top = STAT_META.map((m) => ({ label: m.label, v: weights[m.key] || 0 }))
    .filter((x) => x.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 4);
  return top.map((t) => `${t.label} (${t.v})`).join(', ') || 'All weights 0';
}
