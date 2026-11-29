/**
 * Content-script side of GENERATE_PORT: turns one generation into an AsyncIterable<StreamChunk>.
 * Shape matches `AIProvider.stream` / `AnswerTransport`, so the orchestrator does not know about Ports.
 */
import type { GeneratePortRequest, GeneratePortResponse, GenerateRequest, ProviderError, StreamChunk } from './contracts';
import { GENERATE_PORT } from './contracts';
import { PROVIDER_ERROR_MESSAGES } from './provider-error-messages';
import type { BridgePort } from './remote-settings-store';

export const EXTENSION_WORKER_RESTARTED = PROVIDER_ERROR_MESSAGES['worker-restarted'];
const workerRestarted: ProviderError = { code: 'network', reason: 'worker-restarted', message: EXTENSION_WORKER_RESTARTED };

export function createPortTransport(connect: (name: string) => BridgePort) {
  let seq = 0;
  return async function* transport(request: GenerateRequest, signal: AbortSignal): AsyncIterable<StreamChunk> {
    if (signal.aborted) return;
    const requestId = `gen-${Date.now().toString(36)}-${++seq}`;
    let port: BridgePort;
    try {
      port = connect(GENERATE_PORT);
    } catch {
      if (!signal.aborted) yield { type: 'error', error: workerRestarted };
      return;
    }
    const queue: StreamChunk[] = [];
    let ended = false;
    let wake: (() => void) | null = null;
    const notify = () => {
      wake?.();
      wake = null;
    };

    const onMessage = (value: unknown) => {
      const message = value as Partial<GeneratePortResponse> | null;
      if (message?.requestId !== requestId || !message.chunk) return;
      queue.push(message.chunk);
      if (message.chunk.type !== 'text') ended = true;
      notify();
    };
    const onDisconnect = () => {
      if (!ended) queue.push({ type: 'error', error: workerRestarted });
      ended = true;
      notify();
    };
    const onAbort = () => {
      const abort: GeneratePortRequest = { type: 'abort', requestId };
      try {
        port.postMessage(abort);
        port.disconnect();
      } catch {
        // Port already closed.
      }
      ended = true;
      notify();
    };

    try {
      port.onMessage.addListener(onMessage);
      port.onDisconnect.addListener(onDisconnect);
      signal.addEventListener('abort', onAbort, { once: true });
      const start: GeneratePortRequest = { type: 'start', requestId, request };
      try {
        port.postMessage(start);
      } catch {
        onDisconnect();
      }
      while (true) {
        if (signal.aborted) return;
        const chunk = queue.shift();
        if (chunk) {
          yield chunk;
          if (chunk.type !== 'text') return;
          continue;
        }
        if (ended) return;
        await new Promise<void>((resolve) => (wake = resolve));
      }
    } finally {
      signal.removeEventListener('abort', onAbort);
      port.onMessage.removeListener(onMessage);
      port.onDisconnect.removeListener(onDisconnect);
      if (!signal.aborted) {
        try {
          port.disconnect();
        } catch {
          // Already closed.
        }
      }
    }
  };
}
