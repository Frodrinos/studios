// Image input for the screen question: how each provider family receives `GenerateRequest.images`, and how a
// model without image input is recognized from its catalog or from the provider's error.
import type { ChatMessage, GenerateRequest, ImageAttachment, ProviderConfig, ProviderId, StreamChunk } from '@/src/core/contracts';
import { ProviderFailure } from './errors';
import type { FailureMapper } from './http';
import { isOfficialEndpoint, type reasoningEndpoints } from './latency-profile';

export function imageDataUrl(image: ImageAttachment): string {
  return `data:${image.mimeType};base64,${image.data}`;
}

/** Index of the message the images belong to: the last user message, or -1 without images or user messages. */
export function imageMessageIndex(request: Pick<GenerateRequest, 'messages' | 'images'>, messages: readonly Pick<ChatMessage, 'role'>[] = request.messages): number {
  if (!request.images?.length) return -1;
  return messages.findLastIndex((message) => message.role === 'user');
}

export function visionUnsupported(): ProviderFailure {
  return new ProviderFailure('bad-request', { reason: 'vision-unsupported' });
}

export function imageRejected(): ProviderFailure {
  return new ProviderFailure('bad-request', { reason: 'image-rejected' });
}

/** Statuses providers use when a request carries content the model cannot take or an invalid/oversized image. */
const REJECTED_INPUT_STATUSES = new Set([400, 404, 413, 415, 422]);
const IMAGE_WORDS = /image|vision|multimodal|modalit/i;
const IMAGE_REJECTED_PATTERNS = new RegExp([
  String.raw`too\s+(?:large|big|small|many\s+(?:images|pixels))`,
  String.raw`exceed(?:s|ed)?\s+(?:the\s+)?(?:max(?:imum)?|size|limit|pixel|dimension|\d)`,
  String.raw`max(?:imum)?\s+(?:image\s+)?(?:size|dimensions?|resolution|pixels|bytes)`,
  String.raw`payload\s+too\s+large|entity\s+too\s+large|size\s+limit|file\s+size`,
  String.raw`invalid[_\s]+(?:image|base64|jpeg|media)|image_parse_error`,
  String.raw`(?:could\s+not|cannot|can'?t|unable\s+to|failed\s+to)\s+(?:decode|process|parse|load|read)\b.*image`,
  String.raw`(?:corrupt(?:ed)?|malformed|unreadable|invalid)\s+image`,
  String.raw`image\s+(?:data\s+)?(?:is\s+)?(?:corrupt(?:ed)?|invalid|malformed|empty|unreadable)`,
  String.raw`unsupported\s+image(?:\s+(?:format|type|mime))?(?!\s+(?:input|modalit))`,
].join('|'), 'i');
const VISION_UNSUPPORTED_PATTERNS = new RegExp([
  String.raw`(?:does\s+not|doesn'?t|cannot|can'?t)\s+(?:support|accept|take|handle)\b.*(?:image|vision|multimodal|modalit)`,
  String.raw`(?:image(?:_url)?|vision|multimodal|modalit\w*)\b.*(?:not\s+supported|unsupported|only\s+supported\s+by)`,
  String.raw`not\s+(?:a\s+)?(?:vision|multimodal)\b`,
  String.raw`no\s+endpoints?\s+found\s+that\s+support\s+image`,
  String.raw`unsupported\s+(?:content[_\s]+type|input[_\s]+modalit\w*|modalit\w*|media[_\s]+type)`,
  String.raw`invalid\s+content\s+type`,
  String.raw`unknown\s+variant\s+["'\x60]?image_url`,
  String.raw`cannot\s+use\s+image_url`,
  String.raw`only\s+supports?\s+text\b`,
  String.raw`text[- ]only\s+model`,
  String.raw`missing\s+vision\s+projector`,
].join('|'), 'i');
const STREAM_BAD_REQUEST_CODES = new Set([
  'invalid_request_error',
  'invalid_value',
]);
// Image codes of the Responses API stream error.
const STREAM_IMAGE_CODES = new Set([
  'invalid_image', 'invalid_image_format', 'invalid_base64_image', 'invalid_image_url', 'invalid_image_mode',
  'image_too_large', 'image_too_small', 'image_file_too_large', 'image_parse_error', 'image_content_policy_violation',
  'unsupported_image_media_type', 'empty_image_file', 'image_file_not_found', 'failed_to_download_image',
]);

function bodyText(body: unknown): string {
  if (body === undefined || body === null) return '';
  try {
    return typeof body === 'string' ? body : JSON.stringify(body);
  } catch {
    return '';
  }
}

/**
 * Classifies an image-request error body without logging, storing, or exposing its text.
 * Distinguishes unsupported model modality ('vision-unsupported') from invalid or oversized images
 * ('image-rejected').
 */
export function classifyImageFailure(status: number, body: unknown): ProviderFailure | undefined {
  if (status === 413) return imageRejected();
  if (!REJECTED_INPUT_STATUSES.has(status)) return undefined;
  const text = bodyText(body);
  if (!IMAGE_WORDS.test(text)) return undefined;
  if (IMAGE_REJECTED_PATTERNS.test(text)) return imageRejected();
  if (VISION_UNSUPPORTED_PATTERNS.test(text)) return visionUnsupported();
  return imageRejected();
}

/** Classifies an in-stream SSE error frame for a request carrying images. */
export function classifyStreamImageFailure(
  request: Pick<GenerateRequest, 'images'>,
  status: number,
  body: unknown,
): ProviderFailure | undefined {
  if (!request.images?.length) return undefined;
  let effectiveStatus = status;
  if (!REJECTED_INPUT_STATUSES.has(effectiveStatus) && (status === 0 || status === 200 || status === 500)) {
    const error = (body as { error?: { code?: unknown; type?: unknown; status?: unknown } } | null)?.error;
    if (typeof error?.code === 'string' && STREAM_IMAGE_CODES.has(error.code)) return imageRejected();
    if (error?.type === 'not_found_error') {
      effectiveStatus = 404;
    } else if (
      error?.type === 'invalid_request_error' ||
      error?.status === 'INVALID_ARGUMENT' ||
      (typeof error?.code === 'string' && STREAM_BAD_REQUEST_CODES.has(error.code))
    ) {
      effectiveStatus = 400;
    }
  }
  return classifyImageFailure(effectiveStatus, body);
}

/**
 * Wraps a failure mapper for a request with images: distinguishes unsupported model modality from
 * invalid or oversized images across JSON and plain-text provider errors. The provider's message is
 * read only to classify the failure, never shown, logged, or stored.
 */
export function withImageFailure(request: Pick<GenerateRequest, 'images'>, mapFailure?: FailureMapper): FailureMapper | undefined {
  if (!request.images?.length) return mapFailure;
  return async (status, body, retryAfter, headers) => {
    const imageFailure = classifyImageFailure(status, body);
    if (imageFailure) return imageFailure;
    return mapFailure?.(status, body, retryAfter, headers);
  };
}

type OfficialPresetId = keyof typeof reasoningEndpoints;

/**
 * Models documented as text-only (no vision input) on their official endpoints. Custom proxies and
 * unlisted models stay allowed so new multimodal models work without a release.
 */
const OFFICIAL_TEXT_ONLY_MODELS: Partial<Record<OfficialPresetId, ReadonlySet<string>>> = {
  // https://api-docs.deepseek.com/quick_start/pricing (deepseek-flash supports vision; deepseek-v4-pro does not)
  deepseek: new Set(['deepseek-v4-pro', 'deepseek-chat', 'deepseek-reasoner']),
  // https://console.groq.com/docs/models · https://console.groq.com/docs/vision
  groq: new Set([
    'llama-3.3-70b-versatile',
    'llama-3.1-8b-instant',
    'openai/gpt-oss-20b',
    'openai/gpt-oss-120b',
    'qwen/qwen3-32b',
    'minimaxai/minimax-m2.7',
  ]),
  // https://developers.openai.com/api/docs/models
  openai: new Set(['o3-mini', 'o1-mini', 'o1-preview', 'gpt-3.5-turbo']),
};

export function isKnownTextOnlyPresetModel(id: ProviderId | undefined, model: string, baseUrl?: string): boolean {
  if (!id || !Object.hasOwn(OFFICIAL_TEXT_ONLY_MODELS, id)) return false;
  const presetId = id as OfficialPresetId;
  if (!isOfficialEndpoint(presetId, baseUrl)) return false;
  const normalized = model.trim().toLowerCase();
  const key = presetId === 'openai' ? normalized.replace(/-\d{4}-\d{2}-\d{2}$/, '') : normalized;
  return OFFICIAL_TEXT_ONLY_MODELS[presetId]!.has(key);
}

/**
 * False when the connection's model is known not to accept images: its cached catalog entry says so (the
 * OpenRouter catalog lists input modalities), or it is a documented text-only model on an official preset
 * endpoint. Unknown models are allowed; a provider error then reports 'vision-unsupported'. Chrome built-in
 * AI is checked at run time (see `chromeAiAcceptsImages`).
 */
export function catalogAllowsImages(
  config: Pick<ProviderConfig, 'model' | 'cachedModels'> & Partial<Pick<ProviderConfig, 'id' | 'baseUrl'>>,
): boolean {
  const normalized = config.model.trim().toLowerCase();
  const entry = config.cachedModels?.models.find((model) => model.id.trim().toLowerCase() === normalized);
  if (entry?.images !== undefined) return entry.images;
  return !isKnownTextOnlyPresetModel(config.id, config.model, config.baseUrl);
}

/** The request without its images, for a prompt that also carries their text (`imageOptional`). */
export function withoutImages<T extends Pick<GenerateRequest, 'images' | 'imageOptional'>>(request: T): T {
  const { images: _images, imageOptional: _optional, ...rest } = request;
  return rest as T;
}

function rejectsImages(cause: unknown): boolean {
  return cause instanceof ProviderFailure && cause.error.reason === 'vision-unsupported';
}

/**
 * Streams the request; when the model turns out not to take images (it rejects them before any text) and the
 * prompt also has their text, streams it again without them. Other requests and failures pass through.
 */
export async function* streamWithImageFallback<T extends Pick<GenerateRequest, 'images' | 'imageOptional'>>(
  request: T, open: (request: T) => AsyncIterable<StreamChunk>,
): AsyncGenerator<StreamChunk> {
  if (!request.images?.length || !request.imageOptional) {
    yield* open(request);
    return;
  }
  let started = false;
  try {
    for await (const chunk of open(request)) {
      if (!started && chunk.type === 'error' && chunk.error.reason === 'vision-unsupported') {
        yield* open(withoutImages(request));
        return;
      }
      started = true;
      yield chunk;
    }
  } catch (cause) {
    if (started || !rejectsImages(cause)) throw cause;
    yield* open(withoutImages(request));
  }
}
