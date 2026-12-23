import type { OverlaySurfaceStrings } from '@/src/ui/i18n/overlay';

export const UPDATE_NOTICE_ATTRIBUTE = 'data-suflyor-update-notice';

export interface UpdateNoticeText {
  message: string;
  reload: string;
  dismiss: string;
}

export function updateNoticeText(strings: Pick<OverlaySurfaceStrings, 'empty' | 'actions'>): UpdateNoticeText {
  return { message: strings.empty.extensionUpdated, reload: strings.actions.reloadTab, dismiss: strings.actions.dismiss };
}

/**
 * A small notice left in place of the overlay when the extension context dies during a call
 * (update, reload or disable). It cannot use the extension's stylesheet or any extension API anymore,
 * so it is plain DOM with inline styles (Studios dark palette) in its own shadow root.
 */
export function showUpdateNotice(
  strings: Pick<OverlaySurfaceStrings, 'empty' | 'actions'>,
  position: { x: number; y: number },
  doc: Document = document,
): HTMLElement {
  return renderUpdateNotice(updateNoticeText(strings), position, doc);
}

/**
 * Self-contained, because the background also injects it into tabs whose content script predates an
 * update (`scripting.executeScript` serializes the function): no imports or module-level references.
 */
export function renderUpdateNotice(
  text: UpdateNoticeText,
  position: { x: number; y: number },
  doc: Document = document,
): HTMLElement {
  const clamp = (value: number, min: number, max: number) =>
    (Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min);
  const button = (label: string, style: string) => {
    const element = doc.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.style.cssText = `flex:none;cursor:pointer;font:inherit;${style}`;
    return element;
  };
  const attribute = 'data-suflyor-update-notice';

  doc.querySelector(`[${attribute}]`)?.remove();
  const view = doc.defaultView;
  const maxX = Math.max(8, (view?.innerWidth ?? 1280) - 460);
  const maxY = Math.max(8, (view?.innerHeight ?? 720) - 120);
  const host = doc.createElement('div');
  host.setAttribute(attribute, '');
  host.style.cssText =
    `position:fixed;z-index:2147483647;left:${clamp(position.x, 8, maxX)}px;top:${clamp(position.y, 8, maxY)}px;`;
  const root = host.attachShadow({ mode: 'open' });

  const box = doc.createElement('div');
  box.setAttribute('role', 'status');
  box.style.cssText =
    'box-sizing:border-box;display:flex;align-items:center;gap:10px;max-width:440px;padding:10px 10px 10px 14px;' +
    'border:1px solid rgba(167,139,250,.18);border-radius:14px;background:#131122;color:#f8f7ff;' +
    'font:13px/1.4 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.4);';

  const message = doc.createElement('span');
  message.textContent = text.message;
  message.style.cssText = 'flex:1;min-width:0;';

  const reload = button(text.reload,
    'padding:6px 10px;border:0;border-radius:9px;background:#7c3aed;color:#fff;font-weight:600;');
  reload.addEventListener('click', () => view?.location.reload());

  const dismiss = button('×',
    'width:26px;height:26px;padding:0;border:0;border-radius:8px;background:transparent;color:#afa8cf;font-size:18px;line-height:1;');
  dismiss.setAttribute('aria-label', text.dismiss);
  dismiss.title = text.dismiss;
  dismiss.addEventListener('click', () => host.remove());

  box.append(message, reload, dismiss);
  root.append(box);
  doc.body.append(host);
  return host;
}
