/** The addresses that can name the call: this frame's, and the tab's when the meeting runs in an iframe (Zoom). */
type CallFrame = Pick<Window, 'location' | 'navigation'>;

function callFrames(): CallFrame[] {
  return window.top && window.top !== window ? [window, window.top] : [window];
}

/**
 * Calls `onNewCall` when the address names a different call than before, without a page load. An address that
 * names no call (home, lobby, end screen) changes nothing, so leaving and rejoining the same call is not a new one.
 * The event fires inside the page's own `history.pushState`, before anything of the new call can be on the page.
 */
export function watchCall(
  callId: (url: string) => string | null,
  onNewCall: () => void,
  signal: AbortSignal,
  frames: CallFrame[] = callFrames(),
): void {
  for (const frame of frames) {
    let known: string | null = null;
    const check = () => {
      const next = callId(frame.location.href);
      if (next === null || next === known) return;
      const isNewCall = known !== null;
      known = next;
      if (isNewCall) onNewCall();
    };
    try {
      check();
      frame.navigation.addEventListener('currententrychange', check, { signal });
    } catch {
      // A page of another site embeds the meeting: its address is not readable and names no call.
    }
  }
}
