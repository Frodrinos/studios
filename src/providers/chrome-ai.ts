import type { AIProvider, ModelInfo } from '@/src/core/contracts';
import {
  availabilityError,
  CHROME_AI_IMAGE_INPUTS,
  CHROME_AI_MODEL,
  CHROME_AI_PROBE,
  chromeAiRunner,
  languageModelGlobal,
  toChromeAiError,
  type ChromeAiAvailability,
  type ChromeAiRunner,
} from './chrome-ai-session';

export {
  CHROME_AI_DOWNLOADING,
  CHROME_AI_MODEL,
  CHROME_AI_NOT_DOWNLOADED,
  type ChromeAiAvailability,
} from './chrome-ai-session';

export async function getChromeAiAvailability(): Promise<ChromeAiAvailability> {
  try {
    const model = languageModelGlobal();
    return model ? await model.availability(CHROME_AI_PROBE) : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export const CHROME_AI_PRESET = {
  displayName: 'Chrome built-in AI',
  defaultModel: CHROME_AI_MODEL,
} as const;

export const CHROME_AI_MODELS: readonly ModelInfo[] = [
  {
    id: CHROME_AI_MODEL,
    label: 'Gemini Nano',
    group: 'Chrome',
    recommended: true,
    badges: ['free'],
    description: 'On-device model built into Chrome. Runs locally without an account or API key.',
  },
];

const missingRunner: ChromeAiRunner = {
  availability: async () => 'unavailable',
  async *run(_request, signal) {
    if (!signal.aborted) yield { type: 'error', error: availabilityError('unavailable') };
  },
};

export function createChromeAi(): AIProvider {
  const api = languageModelGlobal();
  const runner = api ? chromeAiRunner(api) : missingRunner;
  return {
    id: 'chrome-ai',
    displayName: CHROME_AI_PRESET.displayName,
    stream: (request, signal) => runner.run({ ...request, model: CHROME_AI_MODEL }, signal),
    async listModels() {
      return CHROME_AI_MODELS.map((model) => ({ ...model, badges: [...(model.badges ?? [])] }));
    },
    async validate(signal) {
      try {
        const state = await runner.availability(signal);
        return state === 'available' ? { ok: true } : { ok: false, error: availabilityError(state) };
      } catch (cause) {
        return { ok: false, error: toChromeAiError(cause) };
      }
    },
  };
}

/** Whether Chrome built-in AI can take an image with the prompt on this device (the screen question). */
export async function chromeAiAcceptsImages(): Promise<boolean> {
  try {
    const model = languageModelGlobal();
    return model ? (await model.availability(CHROME_AI_IMAGE_INPUTS)) !== 'unavailable' : false;
  } catch {
    return false;
  }
}
