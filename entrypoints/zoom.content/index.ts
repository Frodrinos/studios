// Content script on the Zoom web client (see src/content/main.ts). Not in the manifest: the background
// registers it at runtime once the user picks Zoom and grants the optional Zoom host permission
// (src/zoom/registration.ts), for every frame, since the meeting may run in a same-origin iframe.
import { isZoomCallUrl, zoomCallId } from '@/src/core/runtime-messages';
import { runMeetingContentScript, type ContentPlatform } from '@/src/content/main';
import { createZoomAdapter, describeZoomCaptionDom, waitForZoomCall } from '@/src/zoom/adapter';

const zoom: ContentPlatform = {
  id: 'zoom',
  createAdapter: () => createZoomAdapter(),
  waitForCall: (onCall, options) => waitForZoomCall(onCall, options),
  isCallUrl: isZoomCallUrl,
  callId: zoomCallId,
  describeCaptionDom: (verbatim) => describeZoomCaptionDom(document, verbatim),
};

export default defineContentScript({
  registration: 'runtime',
  cssInjectionMode: 'ui',
  main: (ctx) => runMeetingContentScript(ctx, zoom),
});
