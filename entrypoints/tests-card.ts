/**
 * Unlisted script injected on demand into the active tab via `scripting.executeScript` when the user triggers
 * the standalone Tests shortcut (Alt+Q). Idempotent: re-injecting on the same page keeps the single card
 * instance and message listener.
 */
import { createTestsCard } from '@/src/tests/card';
import type { TestsBackgroundMessage, TestsCardAction, TestsPingResponse } from '@/src/tests/messages';

const INSTALLED_KEY = '__suflyorTestsCardInstalled';

export default defineUnlistedScript(() => {
  const globalWindow = window as unknown as Record<string, unknown>;
  if (globalWindow[INSTALLED_KEY]) return;
  globalWindow[INSTALLED_KEY] = true;

  const card = createTestsCard({
    onAction(action) {
      const msg: TestsCardAction = { type: 'suflyor/tests-action', action };
      // Closing must still work when the worker lost its tab state while idle.
      if (action === 'close' || action === 'notice-cancel') card.close();
      void browser.runtime.sendMessage(msg).catch(() => {});
    },
  });

  browser.runtime.onMessage.addListener((raw: unknown, _sender, reply: (response: unknown) => void) => {
    const msg = raw as Partial<TestsBackgroundMessage> | null;
    switch (msg?.type) {
      case 'suflyor/tests-ping':
        reply({ open: card.isOpen() } satisfies TestsPingResponse);
        return;
      case 'suflyor/tests-hide':
        void card.hideForCapture().then(
          (res) => reply(res),
          () => reply({ ok: false, confirmed: false }),
        );
        return true;
      case 'suflyor/tests-close':
        card.close();
        reply({ ok: true });
        return;
      case 'suflyor/tests-state':
        if (msg.state && msg.meta) card.render(msg.state, msg.meta);
        reply({ ok: true });
        return;
    }
  });
});
