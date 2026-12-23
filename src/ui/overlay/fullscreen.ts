/**
 * Keeps a shadow-root overlay host visible and usable when the page puts an element into fullscreen.
 * Chrome paints only the top layer above that element and makes everything outside it inert, top layer included:
 * the host moves into the fullscreen element (and back when fullscreen ends) and is a manual popover (no light
 * dismiss, Escape does not close it), shown again after every fullscreen change so it stays on top.
 * Elements that cannot show children (video, canvas, iframe, img, object, embed) still show the popover above
 * them, without moving the host inside.
 */
const NO_CHILDREN = new Set(['VIDEO', 'CANVAS', 'IFRAME', 'IMG', 'OBJECT', 'EMBED']);

export function keepAboveFullscreen(host: HTMLElement, doc: Document = document): () => void {
  const home = host.parentElement;
  host.setAttribute('popover', 'manual');
  const raise = () => {
    if (!host.isConnected) return;
    const fullscreen = doc.fullscreenElement;
    const inside = fullscreen && home && !fullscreen.contains(home) && !NO_CHILDREN.has(fullscreen.tagName);
    const parent = inside ? fullscreen : home;
    if (parent && host.parentElement !== parent) parent.append(host);
    try {
      if (host.matches(':popover-open')) host.hidePopover();
      host.showPopover();
    } catch {
      // No popover support: z-index still places the host above the page.
    }
  };
  raise();
  doc.addEventListener('fullscreenchange', raise);
  return () => doc.removeEventListener('fullscreenchange', raise);
}
