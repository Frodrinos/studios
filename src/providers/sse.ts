import { ProviderFailure } from './errors';

const MAX_FRAME_CHARS = 1024 * 1024;
const DECODE_BATCH_BYTES = 64 * 1024;

const FAST_SILENCE_MS = 60_000;
// Hidden thoughts are not streamed: 16,384 of them can take about five minutes. A local or custom
// server can need as long to load a model.
const LONG_SILENCE_MS = 300_000;

// Include the wait for headers. Renew on raw bytes, including heartbeats and partial frames.
export function streamInactivity(parent: AbortSignal, think: boolean, ownServer = false) {
  const controller = new AbortController();
  const signal = AbortSignal.any([parent, controller.signal]);
  let timer: ReturnType<typeof setTimeout>;
  const clear = () => clearTimeout(timer);
  function reset() {
    clear();
    timer = setTimeout(() => controller.abort(), think || ownServer ? LONG_SILENCE_MS : FAST_SILENCE_MS);
  }
  reset();
  return { signal, reset, clear };
}

export async function* parseSse(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
  onActivity?: () => void,
): AsyncGenerator<{ data: string; event: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  let buffer = '';
  let skipLf = false;
  let data: string[] = [];
  let event = '';
  let frameChars = 0;

  signal?.addEventListener('abort', cancel, { once: true });
  try {
    while (!signal?.aborted) {
      const chunk = await reader.read();
      if (chunk.done || signal?.aborted) return;
      if (chunk.value.length) onActivity?.();
      // Decode bounded slices so a large fetch chunk can contain many small events safely.
      for (let offset = 0; offset < chunk.value.length; offset += DECODE_BATCH_BYTES) {
        if (signal?.aborted) return;
        const decoded = decoder.decode(chunk.value.subarray(offset, offset + DECODE_BATCH_BYTES), { stream: true });
        if (!decoded) continue;
        const text = skipLf && decoded.startsWith('\n') ? decoded.slice(1) : decoded;
        skipLf = decoded.endsWith('\r');

        let start = 0;
        for (const newline of text.matchAll(/\r\n?|\n/g)) {
          if (signal?.aborted) return;
          const line = buffer + text.slice(start, newline.index);
          buffer = '';
          start = newline.index + newline[0].length;
          if (!line) {
            const payload = data.join('\n');
            const kind = event;
            const hasData = data.length > 0;
            data = [];
            event = '';
            frameChars = 0;
            if (hasData) {
              if (payload.trim() === '[DONE]') return;
              yield { data: payload, event: kind };
            }
            continue;
          }

          frameChars += line.length + 1;
          if (frameChars > MAX_FRAME_CHARS) throw new ProviderFailure('server');
          const colon = line.indexOf(':');
          const field = colon === -1 ? line : line.slice(0, colon);
          const value = colon === -1 ? '' : line.slice(colon + 1).replace(/^ /, '');
          if (field === 'data') data.push(value);
          if (field === 'event') event = value;
        }
        buffer += text.slice(start);
        if (frameChars + buffer.length > MAX_FRAME_CHARS) throw new ProviderFailure('server');
      }
    }
  } finally {
    signal?.removeEventListener('abort', cancel);
    cancel();
    reader.releaseLock();
  }
}
