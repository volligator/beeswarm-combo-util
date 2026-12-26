import { BEES, MUTATIONS, RARITY_HEX, type BeeRarity } from '../data/bees';
import { indexToCR, type SlotData } from '../core/hive';
import { escapeHtml } from './tooltip';

export interface BeePickerOptions {
  slotIdx: number;
  current: SlotData;
  onSave: (next: SlotData) => void;
  onClose: () => void;
  onJumpNextFlagged?: () => void;
  hasNextFlagged?: boolean;
}

const RARITIES: readonly ('All' | BeeRarity)[] = ['All', 'Common', 'Rare', 'Epic', 'Legendary', 'Mythic', 'Event'];

export function openBeePickerModal(opts: BeePickerOptions): void {
  const { slotIdx, current, onSave, onClose } = opts;
  const { c, r } = indexToCR(slotIdx);

  let beeId = current.beeId;
  let gifted = current.gifted;
  let mutationId = current.mutationId;
  let unlocked = current.unlocked || current.beeId > 0;
  let search = '';
  let rarityFilter: 'All' | BeeRarity = 'All';

  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const close = () => {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
    onClose();
  };

  const commit = (closeAfter = true) => {
    onSave({
      beeId,
      gifted: beeId > 0 ? gifted : false,
      mutationId: beeId > 0 ? mutationId : 0,
      unlocked: beeId > 0 ? true : unlocked,
      confidence: 1, // user-verified!
    });
    if (closeAfter) close();
  };

  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);

  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  const renderGridHtml = () => {
    const q = search.trim().toLowerCase();
    const filtered = BEES.filter((b) => {
      if (rarityFilter !== 'All' && b.rarity !== rarityFilter) return false;
      if (!q) return true;
      return b.name.toLowerCase().includes(q) || b.rarity.toLowerCase().includes(q);
    });
    if (filtered.length === 0) {
      return `<p class="muted" style="text-align:center;padding:18px 0">No bees match "${escapeHtml(search)}".</p>`;
    }
    return `<div class="bee-grid">${filtered
      .map((b) => {
        const bgPosX = -(b.spriteCol * 32);
        const bgPosY = -(b.spriteRow * 32);
        const sel = b.id === beeId ? ' selected' : '';
        return `
          <button type="button" class="bee-tile${sel}" data-pick-bee="${b.id}">
            <span class="bee-icon-box" style="background:${RARITY_HEX[b.rarity]}">
              <span class="bee-sprite" style="background-position:${bgPosX}px ${bgPosY}px"></span>
            </span>
            <span>${escapeHtml(b.name)}</span>
          </button>`;
      })
      .join('')}</div>`;
  };

  backdrop.innerHTML = `
    <div class="modal-box" role="dialog" aria-modal="true" aria-label="Edit Hive Slot">
      <div class="modal-head">
        <strong>Edit Slot (Col ${c}, Row ${r})</strong>
        <button type="button" class="small ghost" data-action="close">✕</button>
      </div>
      <div class="modal-body">
        <div class="btn-row" style="margin-bottom:8px">
          <button type="button" id="bp-gifted" class="small${gifted ? ' active' : ''}" data-tip="Gifted bees satisfy both gifted and normal combo requirements.">★ Gifted: ${gifted ? 'ON' : 'OFF'}</button>
          <button type="button" id="bp-empty" class="small" data-tip="Clear this slot (keeps slot unlocked in your hive).">Set Empty</button>
          ${r > 5 ? `<button type="button" id="bp-lock" class="small${!unlocked ? ' danger' : ''}" data-tip="Mark slot as unbought/locked so the optimizer will not place bees here.">${unlocked ? 'Lock Slot' : 'Unlock Slot'}</button>` : ''}
        </div>

        <div style="margin-bottom:10px">
          <div style="font-size:12px;color:var(--muted);margin-bottom:4px">Mutation (needed for mutation-specific combos):</div>
          <div class="mut-grid" id="bp-muts">
            <button type="button" class="small${mutationId === 0 ? ' active' : ''}" data-mut="0">None</button>
            ${MUTATIONS.map(
              (m) =>
                `<button type="button" class="small${mutationId === m.id ? ' active' : ''}" data-mut="${m.id}" style="border-left:3px solid ${m.hex}">${escapeHtml(m.name)}</button>`,
            ).join('')}
          </div>
        </div>

        <input type="search" id="bp-search" placeholder="Search bee by name or rarity (e.g. Buoyant, Tadpole, Mythic)..." style="width:100%;margin-bottom:6px" autocomplete="off" />
        <div class="btn-row" id="bp-rarities" style="margin-bottom:4px">
          ${RARITIES.map((rar) => `<button type="button" class="small${rarityFilter === rar ? ' active' : ''}" data-rarity="${rar}">${rar}</button>`).join('')}
        </div>
        <div id="bp-grid">${renderGridHtml()}</div>
      </div>
      <div class="modal-foot">
        ${opts.hasNextFlagged ? `<button type="button" class="small" id="bp-next-flag">Save & Next Flagged (?)</button>` : ''}
        <button type="button" data-action="close">Cancel</button>
        <button type="button" class="primary" id="bp-apply">Save Slot</button>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const gridEl = backdrop.querySelector('#bp-grid') as HTMLElement;
  const searchInput = backdrop.querySelector('#bp-search') as HTMLInputElement;
  const giftedBtn = backdrop.querySelector('#bp-gifted') as HTMLButtonElement;
  const lockBtn = backdrop.querySelector('#bp-lock') as HTMLButtonElement | null;

  const refreshGrid = () => {
    gridEl.innerHTML = renderGridHtml();
  };

  searchInput.addEventListener('input', () => {
    search = searchInput.value;
    refreshGrid();
  });

  // Auto-focus search on desktop (avoid jarring virtual keyboard pop-up on tiny touchscreens)
  if (window.innerWidth > 760) {
    searchInput.focus();
  }

  backdrop.querySelectorAll('[data-action="close"]').forEach((el) => el.addEventListener('click', close));

  giftedBtn.addEventListener('click', () => {
    gifted = !gifted;
    giftedBtn.classList.toggle('active', gifted);
    giftedBtn.textContent = `★ Gifted: ${gifted ? 'ON' : 'OFF'}`;
  });

  backdrop.querySelector('#bp-empty')?.addEventListener('click', () => {
    beeId = 0;
    gifted = false;
    mutationId = 0;
    unlocked = true;
    commit(true);
  });

  lockBtn?.addEventListener('click', () => {
    unlocked = !unlocked;
    if (!unlocked) {
      beeId = 0;
      gifted = false;
      mutationId = 0;
    }
    commit(true);
  });

  backdrop.querySelector('#bp-muts')?.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest('[data-mut]') as HTMLElement | null;
    if (!btn) return;
    mutationId = Number(btn.dataset.mut || 0);
    backdrop.querySelectorAll('[data-mut]').forEach((el) => {
      el.classList.toggle('active', Number((el as HTMLElement).dataset.mut) === mutationId);
    });
  });

  backdrop.querySelector('#bp-rarities')?.addEventListener('click', (e) => {
    const btn = (e.target as Element).closest('[data-rarity]') as HTMLElement | null;
    if (!btn) return;
    rarityFilter = (btn.dataset.rarity || 'All') as 'All' | BeeRarity;
    backdrop.querySelectorAll('[data-rarity]').forEach((el) => {
      el.classList.toggle('active', (el as HTMLElement).dataset.rarity === rarityFilter);
    });
    refreshGrid();
  });

  gridEl.addEventListener('click', (e) => {
    const tile = (e.target as Element).closest('[data-pick-bee]') as HTMLElement | null;
    if (!tile) return;
    beeId = Number(tile.dataset.pickBee || 0);
    unlocked = true;
    // Fast workflow: clicking a bee updates highlight; double-click or Save applies!
    // Actually single-click selects visually and keeps gifted/mutation editable, or click again to save!
    const wasSelected = tile.classList.contains('selected');
    gridEl.querySelectorAll('.bee-tile').forEach((el) => el.classList.remove('selected'));
    tile.classList.add('selected');
    if (wasSelected) {
      commit(true);
    }
  });

  backdrop.querySelector('#bp-apply')?.addEventListener('click', () => commit(true));
  backdrop.querySelector('#bp-next-flag')?.addEventListener('click', () => {
    commit(true);
    opts.onJumpNextFlagged?.();
  });
}
