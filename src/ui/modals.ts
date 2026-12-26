import { decodeShareCode, encodeShareCode, type UserConfig } from '../core/storage';
import { escapeHtml } from './tooltip';

const GITHUB_ISSUES_URL = 'https://github.com/volligator/beeswarm-combo-util/issues/new';
const FEEDBACK_ENDPOINT = (import.meta.env.VITE_FEEDBACK_ENDPOINT as string | undefined) || '';

export function openImportExportModal(
  config: UserConfig,
  onImport: (imported: ReturnType<typeof decodeShareCode>) => void,
): void {
  const code = encodeShareCode(config);
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const close = () => {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  const withinDiscord = code.length <= 2000;

  backdrop.innerHTML = `
    <div class="modal-box" role="dialog" aria-modal="true" aria-label="Import and Export Hive Code">
      <div class="modal-head">
        <strong>Import / Export Hive Code</strong>
        <button type="button" class="small ghost" data-close>✕</button>
      </div>
      <div class="modal-body">
        <p class="muted" style="margin-top:0">
          Your entire hive, active buff weights, swap budget, and pinned/banned combos encode directly into this compact cookie string. Save it to Notepad or share it on Discord!
        </p>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
          <strong style="font-size:13px">Export Code</strong>
          <span class="badge ${withinDiscord ? 'good' : 'warn'}">${code.length} / 2000 chars ${withinDiscord ? '(Discord ready)' : '(over Discord limit)'}</span>
        </div>
        <textarea id="ie-export" class="mono" rows="3" readonly style="width:100%;font-size:12px;word-break:break-all">${escapeHtml(code)}</textarea>
        <div class="btn-row" style="margin-top:6px;margin-bottom:14px">
          <button type="button" class="primary small" id="ie-copy">Copy Code</button>
          <span id="ie-copy-msg" class="muted" style="font-size:12px"></span>
        </div>

        <strong style="font-size:13px;display:block;margin-bottom:4px">Import Code</strong>
        <textarea id="ie-import" class="mono" rows="3" placeholder="Paste a BSS1:... code here" style="width:100%;font-size:12px"></textarea>
        <div id="ie-error" style="color:var(--red);font-size:12px;margin-top:4px;min-height:16px"></div>
      </div>
      <div class="modal-foot">
        <button type="button" data-close>Close</button>
        <button type="button" class="primary" id="ie-load">Import & Analyze</button>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);
  backdrop.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', close));

  const exportArea = backdrop.querySelector('#ie-export') as HTMLTextAreaElement;
  const copyMsg = backdrop.querySelector('#ie-copy-msg') as HTMLElement;
  backdrop.querySelector('#ie-copy')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(exportArea.value);
      copyMsg.textContent = 'Copied to clipboard!';
    } catch {
      exportArea.select();
      document.execCommand('copy');
      copyMsg.textContent = 'Selected & copied!';
    }
  });

  const importArea = backdrop.querySelector('#ie-import') as HTMLTextAreaElement;
  const errEl = backdrop.querySelector('#ie-error') as HTMLElement;
  backdrop.querySelector('#ie-load')?.addEventListener('click', () => {
    errEl.textContent = '';
    try {
      const parsed = decodeShareCode(importArea.value);
      close();
      onImport(parsed);
    } catch (err) {
      errEl.textContent = err instanceof Error ? err.message : 'Invalid hive code.';
    }
  });
}

export function openFeedbackModal(config: UserConfig): void {
  const openedAt = Date.now();
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const close = () => {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  const hasEndpoint = FEEDBACK_ENDPOINT.length > 0;

  backdrop.innerHTML = `
    <div class="modal-box" role="dialog" aria-modal="true" aria-label="Send Feedback">
      <div class="modal-head">
        <strong>Send Feedback</strong>
        <button type="button" class="small ghost" data-close>✕</button>
      </div>
      <form class="modal-body" id="fb-form">
        <p class="muted" style="margin-top:0">
          ${
            hasEndpoint
              ? `Spotted a wrong combo effect, a screenshot detection quirk, or have an idea? Send quick feedback below (no login required), or <a href="${GITHUB_ISSUES_URL}" target="_blank" rel="noopener noreferrer">open a GitHub Issue</a>.`
              : `Spotted a wrong combo effect, a screenshot detection quirk, or have an idea? Fill this out to pre-fill a GitHub Issue (or copy the report to share on Discord).`
          }
        </p>

        <div style="margin-bottom:8px">
          <label for="fb-cat" style="display:block;font-size:12px;margin-bottom:3px">Category</label>
          <select id="fb-cat" style="width:100%">
            <option value="Bug Report">Bug Report</option>
            <option value="Screenshot Detection">Screenshot Detection Issue</option>
            <option value="Combo / Buff Data">Combo / Buff Data Correction</option>
            <option value="Feature Request">Feature Request</option>
            <option value="Feedback">General Feedback</option>
          </select>
        </div>

        <div style="margin-bottom:8px">
          <label for="fb-msg" style="display:block;font-size:12px;margin-bottom:3px">Message (required)</label>
          <textarea id="fb-msg" rows="4" maxlength="1800" required placeholder="Tell us what happened or what you'd like improved..." style="width:100%"></textarea>
        </div>

        ${
          hasEndpoint
            ? `<div style="margin-bottom:8px">
                <label for="fb-contact" style="display:block;font-size:12px;margin-bottom:3px">Discord / Roblox handle (optional)</label>
                <input type="text" id="fb-contact" maxlength="80" placeholder="Optional — if you'd like a reply" style="width:100%" />
              </div>`
            : ''
        }

        <input type="text" id="fb-web" tabindex="-1" autocomplete="off" class="sr-only" aria-hidden="true" />

        <label style="display:flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);cursor:pointer">
          <input type="checkbox" id="fb-include-hive" />
          Attach my current hive code (helps reproduce optimizer bugs)
        </label>

        <div id="fb-status" style="margin-top:8px;font-size:12px;min-height:18px"></div>
      </form>
      <div class="modal-foot">
        <button type="button" class="small" id="fb-copy" style="margin-right:auto">Copy Report</button>
        <button type="button" data-close>Close</button>
        <button type="submit" form="fb-form" class="primary" id="fb-submit">${hasEndpoint ? 'Send Feedback' : 'Open GitHub Issue ↗'}</button>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);
  backdrop.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', close));

  const form = backdrop.querySelector('#fb-form') as HTMLFormElement;
  const statusEl = backdrop.querySelector('#fb-status') as HTMLElement;
  const submitBtn = backdrop.querySelector('#fb-submit') as HTMLButtonElement;

  const buildReport = () => {
    const category = (backdrop.querySelector('#fb-cat') as HTMLSelectElement).value;
    const message = (backdrop.querySelector('#fb-msg') as HTMLTextAreaElement).value.trim();
    const includeHive = (backdrop.querySelector('#fb-include-hive') as HTMLInputElement).checked;
    const hiveCode = includeHive ? encodeShareCode(config) : '';
    const title = `[${category}] ${message.slice(0, 60)}${message.length > 60 ? '...' : ''}`;
    const body = hiveCode
      ? `${message}\n\n**Hive Code:**\n\`\`\`\n${hiveCode}\n\`\`\``
      : message;
    return { category, message, hiveCode, title, body };
  };

  backdrop.querySelector('#fb-copy')?.addEventListener('click', async () => {
    const { title, body } = buildReport();
    try {
      await navigator.clipboard.writeText(`${title}\n\n${body}`);
      statusEl.style.color = 'var(--green)';
      statusEl.textContent = 'Report copied to clipboard!';
    } catch {
      statusEl.style.color = 'var(--muted)';
      statusEl.textContent = 'Could not copy automatically.';
    }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const { category, message, hiveCode, title, body } = buildReport();
    if (message.length < 4) {
      statusEl.style.color = 'var(--red)';
      statusEl.textContent = 'Please enter a short message first.';
      return;
    }

    if (!hasEndpoint) {
      const url = `${GITHUB_ISSUES_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
      window.open(url, '_blank', 'noopener,noreferrer');
      close();
      return;
    }

    const contact = (backdrop.querySelector('#fb-contact') as HTMLInputElement | null)?.value.trim() || '';
    const website = (backdrop.querySelector('#fb-web') as HTMLInputElement).value;

    submitBtn.disabled = true;
    statusEl.style.color = 'var(--muted)';
    statusEl.textContent = 'Sending...';

    try {
      const res = await fetch(FEEDBACK_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          message,
          contact,
          website,
          elapsedMs: Date.now() - openedAt,
          hiveCode,
        }),
      });
      const data = (await res.json().catch(() => ({ ok: false, error: 'Server error' }))) as {
        ok?: boolean;
        error?: string;
      };
      if (res.ok && data.ok) {
        statusEl.style.color = 'var(--green)';
        statusEl.textContent = 'Thanks! Your feedback was delivered.';
        form.reset();
        setTimeout(close, 1100);
      } else {
        statusEl.style.color = 'var(--red)';
        statusEl.textContent = data.error || 'Could not submit right now. Use Copy Report or GitHub Issues!';
        submitBtn.disabled = false;
      }
    } catch {
      statusEl.style.color = 'var(--red)';
      statusEl.textContent = 'Could not reach feedback server. Use Copy Report or GitHub Issues!';
      submitBtn.disabled = false;
    }
  });
}

export function openPrivacyModal(onClearData: () => void): void {
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';

  const close = () => {
    window.removeEventListener('keydown', onKey);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') close();
  };
  window.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  backdrop.innerHTML = `
    <div class="modal-box" role="dialog" aria-modal="true" aria-label="Cookies and Privacy">
      <div class="modal-head">
        <strong>Cookies & Privacy</strong>
        <button type="button" class="small ghost" data-close>✕</button>
      </div>
      <div class="modal-body">
        <p style="margin-top:0">
          This tool uses <strong>strictly-necessary functional cookies only</strong> (<code class="mono">bsscombo_v1</code> &amp; <code class="mono">bsscombo_presets_v1</code>) to save your hive layout and custom buff weights locally on your device.
        </p>
        <ul style="padding-left:18px;margin:8px 0;color:var(--muted)">
          <li><strong>Zero advertising, zero analytics, zero third-party trackers.</strong></li>
          <li><strong>100% client-side processing:</strong> Your uploaded hive screenshots never leave your browser and are discarded from memory as soon as you confirm your hive.</li>
          <li>Under EU ePrivacy rules (Art. 5(3)), purely functional storage needed to deliver a user-requested tool does not require an ad-tracking banner — and you can wipe all saved cookies anytime below.</li>
        </ul>
      </div>
      <div class="modal-foot">
        <button type="button" class="danger" id="priv-clear">Clear Saved Cookies</button>
        <button type="button" class="primary" data-close>Done</button>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);
  backdrop.querySelectorAll('[data-close]').forEach((el) => el.addEventListener('click', close));
  backdrop.querySelector('#priv-clear')?.addEventListener('click', () => {
    onClearData();
    close();
  });
}
