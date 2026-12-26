// Lightweight global tooltip supporting desktop hover/focus AND mobile tap on `.tip-icon`!

let tipEl: HTMLElement | null = null;
let pinnedTarget: HTMLElement | null = null;
let initialized = false;

function positionTooltip(target: HTMLElement): void {
  if (!tipEl) return;
  const rect = target.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  tipEl.style.left = '0px';
  tipEl.style.top = '0px';
  const tw = tipEl.offsetWidth || 220;
  const th = tipEl.offsetHeight || 40;

  let left = rect.left + rect.width / 2 - tw / 2;
  left = Math.max(10, Math.min(vw - tw - 10, left));

  let top = rect.top - th - 8;
  if (top < 10) {
    top = rect.bottom + 8;
  }
  if (top + th > vh - 10) {
    top = Math.max(10, vh - th - 10);
  }

  tipEl.style.left = `${Math.round(left)}px`;
  tipEl.style.top = `${Math.round(top)}px`;
}

export function showTooltip(target: HTMLElement, text: string): void {
  if (!tipEl || !text) return;
  tipEl.textContent = text;
  tipEl.classList.add('show');
  tipEl.setAttribute('aria-hidden', 'false');
  positionTooltip(target);
}

export function hideTooltip(): void {
  if (!tipEl) return;
  tipEl.classList.remove('show');
  tipEl.setAttribute('aria-hidden', 'true');
  pinnedTarget = null;
}

export function initTooltips(): void {
  if (initialized) return;
  initialized = true;
  tipEl = document.getElementById('tooltip');
  if (!tipEl) return;

  const findTipTarget = (el: EventTarget | null): HTMLElement | null => {
    if (!(el instanceof Element)) return null;
    return el.closest('[data-tip]') as HTMLElement | null;
  };

  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const t = findTipTarget(e.target);
    if (t && t.dataset.tip) {
      showTooltip(t, t.dataset.tip);
    }
  });

  document.addEventListener('pointerout', (e) => {
    if (e.pointerType === 'touch') return;
    const t = findTipTarget(e.target);
    if (t && t !== pinnedTarget) {
      hideTooltip();
    }
  });

  document.addEventListener('focusin', (e) => {
    const t = findTipTarget(e.target);
    if (t && t.dataset.tip) {
      showTooltip(t, t.dataset.tip);
    }
  });

  document.addEventListener('focusout', () => {
    if (!pinnedTarget) hideTooltip();
  });

  // Mobile-friendly tap tooltips: works on `.tip-icon` AND non-button `[data-tip]` badges/KPI boxes!
  document.addEventListener('click', (e) => {
    const el = e.target instanceof Element ? e.target : null;
    const tipIcon = el?.closest('.tip-icon') as HTMLElement | null;
    if (tipIcon && tipIcon.dataset.tip) {
      e.preventDefault();
      e.stopPropagation();
      if (pinnedTarget === tipIcon) {
        hideTooltip();
      } else {
        pinnedTarget = tipIcon;
        showTooltip(tipIcon, tipIcon.dataset.tip);
      }
      return;
    }

    const passiveTip = el?.closest('.badge[data-tip], .kpi-box[data-tip]') as HTMLElement | null;
    if (passiveTip && passiveTip.dataset.tip) {
      if (pinnedTarget === passiveTip) {
        hideTooltip();
      } else {
        pinnedTarget = passiveTip;
        showTooltip(passiveTip, passiveTip.dataset.tip);
      }
      return;
    }

    if (pinnedTarget) {
      hideTooltip();
    }
  });

  window.addEventListener('scroll', hideTooltip, { passive: true, capture: true });
}

export function escapeAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function tipButtonHtml(tip: string, label = '?'): string {
  return `<button type="button" class="tip-icon" data-tip="${escapeAttr(tip)}" aria-label="${escapeAttr(tip)}">${label}</button>`;
}
