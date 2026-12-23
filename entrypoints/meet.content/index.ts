// Content script on Google Meet (see src/content/main.ts).
import { isMeetCallUrl, meetCallId } from '@/src/core/runtime-messages';
import { runMeetingContentScript, type ContentPlatform } from '@/src/content/main';
import { createMeetAdapter } from '@/src/meet/adapter';
import { waitForCallSurface } from '@/src/meet/call-surface';

const meet: ContentPlatform = {
  id: 'meet',
  createAdapter: () => createMeetAdapter(),
  waitForCall: (onCall, options) => waitForCallSurface(onCall, options),
  isCallUrl: isMeetCallUrl,
  callId: meetCallId,
};

export default defineContentScript({
  matches: ['https://meet.google.com/*'],
  cssInjectionMode: 'ui',
  main: (ctx) => runMeetingContentScript(ctx, meet),
});
