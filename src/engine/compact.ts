import type { PublicConnection } from '@/src/core/contracts';

/** Local models at or below this size get the compact prompt. */
const COMPACT_MAX_BILLION_PARAMS = 4;

// A size token in a model name: "llama3.2:3b", "qwen2.5:0.5b", "Llama-3.2-1B-Instruct", "smollm2:360m", "gemma3n:e2b".
const SIZE_TOKEN = /(?:^|[:\-_/\s])e?(\d+(?:\.\d+)?)([bm])(?=$|[-_:.\s])/gi;
// Ollama library names whose default tag is 4B parameters or less, so the name carries no size.
const SMALL_BY_DEFAULT = new Set([
  'llama3.2', 'phi3', 'phi3.5', 'phi4-mini', 'gemma3', 'gemma3n', 'tinyllama', 'smollm', 'smollm2',
]);

/** True when an Ollama model name looks like ≤ 4B parameters. Unknown sizes count as large. */
export function isSmallModelName(model: string): boolean {
  const name = model.trim().toLowerCase();
  const sizes = [...name.matchAll(SIZE_TOKEN)].map(([, value, unit]) => Number(value) / (unit === 'm' ? 1000 : 1));
  if (sizes.length > 0) return Math.max(...sizes) <= COMPACT_MAX_BILLION_PARAMS;
  const base = name.split('/').pop()!.replace(/:latest$/, '');
  return SMALL_BY_DEFAULT.has(base);
}

/** Small-context models get `PromptInput.compact`: Chrome built-in AI always, Ollama when the model looks small. */
export function wantsCompactPrompt(provider: PublicConnection | null): boolean {
  if (!provider) return false;
  if (provider.id === 'chrome-ai') return true;
  return provider.id === 'ollama' && isSmallModelName(provider.model);
}
