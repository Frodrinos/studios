/**
 * Cross-surface capture hygiene: before ANY screenshot in a tab (screen question or standalone Tests),
 * hides BOTH Studios UI surfaces (`suflyor-overlay` in all frames and `suflyor-tests-card`), confirms the
 * paint via double-rAF + 0×0 layout-box verification, and restores them immediately after capture.
 *
 * If another surface is present and cannot be confirmed hidden, callers fail closed (never capture).
 */

export type SurfaceTag = 'suflyor-overlay' | 'suflyor-tests-card';

export interface FrameHideResult {
  hid: number;
  confirmed: boolean;
}

export interface TabSurfaceHideResult {
  confirmed: boolean;
  restore(): Promise<void>;
}

export type TabSurfaceHider = (tabId: number, allowCallerRedact: boolean) => Promise<TabSurfaceHideResult>;

/**
 * Self-contained function serialized into every accessible frame of a tab via `chrome.scripting.executeScript`.
 * Must not reference any outer module bindings.
 */
export function hideFrameSurfacesScript(
  ownTag: SurfaceTag,
  allowCallerRedact: boolean,
  token: string,
): Promise<FrameHideResult> {
  const isHostHidden = (host: HTMLElement): boolean => {
    if (!host.isConnected) return true;
    const hostBox = host.getBoundingClientRect();
    if (hostBox.width !== 0 || hostBox.height !== 0) return false;
    const inner = host.shadowRoot?.querySelector<HTMLElement>('[data-sf-overlay], .sf-tests-card');
    if (inner) {
      const innerBox = inner.getBoundingClientRect();
      if (innerBox.width !== 0 || innerBox.height !== 0) return false;
    }
    return true;
  };

  const hosts = [...document.querySelectorAll<HTMLElement>('suflyor-overlay, suflyor-tests-card')];
  const hiddenHosts: HTMLElement[] = [];

  for (const host of hosts) {
    const tag = host.tagName.toLowerCase();
    // Skip the caller's own surface if it was already hidden by the caller (and either confirmed 0×0
    // or the caller explicitly handles its own top-frame redaction).
    if (tag === ownTag && host.dataset.sfHidden === 'true' && (allowCallerRedact || isHostHidden(host))) {
      continue;
    }
    host.dataset.sfCaptureToken = token;
    host.dataset.sfHidden = 'true';
    try {
      if (host.matches(':popover-open')) host.hidePopover();
    } catch {
      // Ignore when Popover API is unavailable.
    }
    void host.offsetHeight;
    hiddenHosts.push(host);
  }

  if (hiddenHosts.length === 0) return Promise.resolve({ hid: 0, confirmed: true });

  const allHidden = () => hiddenHosts.every(isHostHidden);

  return new Promise<FrameHideResult>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve({ hid: hiddenHosts.length, confirmed: ok && allHidden() });
    };
    const timer = window.setTimeout(() => finish(false), 1500); // Generous: a busy page paints slowly.
    const settle = () => window.setTimeout(() => finish(allHidden()), 0);
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      if (allHidden()) return settle();
      window.requestAnimationFrame(() => settle());
    }));
  });
}

/**
 * Self-contained restore function serialized into every accessible frame via `chrome.scripting.executeScript`.
 * Restores only hosts hidden by the matching capture token. Must not reference any outer module bindings.
 */
export function restoreFrameSurfacesScript(token: string): void {
  const hosts = document.querySelectorAll<HTMLElement>('suflyor-overlay, suflyor-tests-card');
  for (const host of hosts) {
    if (host.dataset.sfCaptureToken !== token) continue;
    delete host.dataset.sfCaptureToken;
    delete host.dataset.sfHidden;
    try {
      if (host.isConnected && !host.matches(':popover-open')) host.showPopover();
    } catch {
      // Ignore when Popover API is unavailable.
    }
  }
}

export interface ExecuteScriptResult<T> {
  frameId?: number;
  result?: T;
}

export interface SurfaceHideScripting {
  hide(tabId: number, ownTag: SurfaceTag, allowCallerRedact: boolean, token: string): Promise<Array<ExecuteScriptResult<FrameHideResult>>>;
  restore(tabId: number, token: string): Promise<void>;
}

const noop = async () => {};

/**
 * Coordinates hiding all other Studios surfaces across all frames in a tab before capture,
 * failing closed (and immediately restoring any partially hidden surfaces) if any frame fails to confirm.
 */
export function createTabSurfaceHider(
  scripting: SurfaceHideScripting,
  ownTag: SurfaceTag,
  nextToken: () => string = () => crypto.randomUUID(),
): TabSurfaceHider {
  return async (tabId, allowCallerRedact) => {
    const token = nextToken();
    let results: Array<ExecuteScriptResult<FrameHideResult>>;
    try {
      results = await scripting.hide(tabId, ownTag, allowCallerRedact, token);
    } catch {
      await scripting.restore(tabId, token).catch(() => {});
      return { confirmed: false, restore: noop };
    }
    if (!Array.isArray(results) || results.length === 0) {
      return { confirmed: false, restore: noop };
    }
    const anyHid = results.some((entry) => (entry.result?.hid ?? 0) > 0);
    const allConfirmed = results.every((entry) => entry.result?.confirmed === true);
    const restore = anyHid
      ? async () => {
          await scripting.restore(tabId, token).catch(() => {});
        }
      : noop;

    if (!allConfirmed) {
      await restore();
      return { confirmed: false, restore: noop };
    }
    return { confirmed: true, restore };
  };
}
