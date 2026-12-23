import { MIN_CAPTURE_INTERVAL_MS, verifyScreenPaint, type CaptureFormat } from './screen-capture';

// Executed in the top frame after all Studios surfaces have confirmed their hide.
// A fresh two-color mark distinguishes the new compositor frame from a cached screenshot.
// No text or pixels from the meeting are read by this script.
function markPaint(id: string, colors: number[]): Promise<boolean> {
  const mark = document.createElement('div');
  mark.id = id;
  // The mark covers the same pixels in the corner of the screen when the page is pinch-zoomed or sets CSS zoom.
  const zoom = document.documentElement.currentCSSZoom;
  const { scale, offsetLeft, offsetTop } = visualViewport!;
  const unit = 3 / (devicePixelRatio * zoom);
  mark.style.cssText = `all:initial!important;position:fixed!important;top:0!important;left:0!important;
    transform:translate(${offsetLeft / zoom}px,${offsetTop / zoom}px) scale(${1 / scale})!important;transform-origin:0 0!important;
    width:${unit * 2}px!important;height:${unit}px!important;pointer-events:none!important;
    z-index:2147483647!important;forced-color-adjust:none!important;
    background:linear-gradient(to right,rgb(${colors.slice(0, 3)}) 50%,rgb(${colors.slice(3)}) 50%)!important`;
  document.documentElement.append(mark);
  // The top layer is above any fullscreen element, also one that cannot show children (video, canvas, iframe),
  // and outside a filter or transform on the page root (dark-mode and contrast extensions).
  mark.popover = 'manual';
  mark.showPopover();
  setTimeout(() => mark.remove(), 5000); // Worker teardown must not leave the mark behind.
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 2500);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      clearTimeout(timer);
      resolve(mark.isConnected && [...document.querySelectorAll('suflyor-overlay, suflyor-tests-card')]
        .every((host) => host.getClientRects().length === 0));
    }));
  });
}

export async function capturePaintedTab(windowId: number, tabId: number, type: CaptureFormat = 'image/png'): Promise<string> {
  const id = 'sf-' + crypto.randomUUID();
  // Muted colors: a display color profile clips saturated ones, and the frame would not match.
  const colors = Array.from(crypto.getRandomValues(new Uint8Array(6)), (value) => 80 + value % 96);
  const target = { tabId };
  try {
    const [paint] = await browser.scripting.executeScript({ target, func: markPaint, args: [id, colors] });
    if (!paint?.result) throw new Error('Unconfirmed screen paint');
    return await captureStableTab(windowId, tabId, browser.tabs, (frame) => verifyScreenPaint(frame, colors, type));
  } finally {
    await browser.scripting.executeScript({
      target, func: (key: string) => document.getElementById(key)?.remove(), args: [id],
    }).catch(() => {});
  }
}

let nextCapture = -Infinity;

/** Waits until Chrome allows another `captureVisibleTab` call. All captures share the limit, second attempts included. */
async function captureTurn(): Promise<void> {
  const now = performance.now();
  const turn = Math.max(now, nextCapture);
  nextCapture = turn + MIN_CAPTURE_INTERVAL_MS;
  if (turn > now) await new Promise((resolve) => setTimeout(resolve, turn - now));
}

/**
 * Takes a frame that `verify` accepts, on the second attempt at the latest.
 * A tab can lose focus and regain it between the two tabs.get checks. Discard that frame too.
 */
export async function captureStableTab(
  windowId: number,
  tabId: number,
  tabs: typeof browser.tabs,
  verify: (frame: string) => Promise<string | null>,
): Promise<string> {
  let changed = false;
  const activated = (info: { windowId: number }) => {
    if (info.windowId === windowId) changed = true;
  };
  const updated = (id: number, change: { status?: string; url?: string }) => {
    if (id === tabId && (change.status === 'loading' || change.url !== undefined)) changed = true;
  };
  tabs.onActivated.addListener(activated);
  tabs.onUpdated.addListener(updated);
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      await captureTurn();
      const tab = await tabs.get(tabId);
      if (!tab.active || tab.windowId !== windowId) throw new Error('Inactive capture tab');
      if (changed) throw new Error('Tab changed during capture');
      const frame = await tabs.captureVisibleTab(windowId, { format: 'png' });
      if (changed) throw new Error('Tab changed during capture');
      const clean = await verify(frame);
      if (changed) throw new Error('Tab changed during capture');
      if (clean) return clean;
    }
    throw new Error('Stale screen capture');
  } finally {
    tabs.onActivated.removeListener(activated);
    tabs.onUpdated.removeListener(updated);
  }
}
