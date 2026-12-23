import type { ModelInfo } from '@/src/core/contracts';

const MODEL_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  'gpt-6.3-astra': 'GPT-6.3 Astra',
  'gpt-6-luna': 'GPT-6 Luna',
  'gpt-6-sol': 'GPT-6 Sol',
  'gpt-6-astra': 'GPT-6 Astra',
  'gpt-6.2-sol': 'GPT-6.2 Sol',
  'gpt-6.2-astra': 'GPT-6.2 Astra',
  'gpt-6.1-sol': 'GPT-6.1 Sol',
  'gpt-6.1-terra': 'GPT-6.1 Terra',
  'gpt-5.6-sol': 'GPT-5.6 Sol',
  'gpt-5.6-terra': 'GPT-5.6 Terra',
  'gpt-5.6-luna': 'GPT-5.6 Luna',
  'gpt-5.5': 'GPT-5.5',
  'gpt-oss-120b': 'GPT-OSS 120B',
  'gpt-oss-20b': 'GPT-OSS 20B',
  'gpt-4o-mini': 'GPT-4o mini',
  'gpt-4.1-mini': 'GPT-4.1 mini',
  'gpt-4.1': 'GPT-4.1',
  'gpt-4o': 'GPT-4o',
  'o4-mini': 'o4-mini',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
  'gemini-3.6-flash': 'Gemini 3.6 Flash',
  'gemini-helium': 'Gemini Helium',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
  'gemini-4-neon': 'Gemini 4 Neon',
  'gemini-4-argon': 'Gemini 4 Argon',
  'gemini-4-carbon': 'Gemini 4 Carbon',
  'gemini-3.1-pro-preview': 'Gemini 3.1 Pro Preview',
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash-Lite',
  'gemini-2.5-flash': 'Gemini 2.5 Flash',
  'gemini-2.5-flash-lite': 'Gemini 2.5 Flash-Lite',
  'gemini-2.5-pro': 'Gemini 2.5 Pro',
  'gemini-2.5-pro-preview': 'Gemini 2.5 Pro',
  'gemma-4-31b-it': 'Gemma 4 31B',
  'gemini-nano': 'Gemini Nano',
  'claude-fable-5-2': 'Claude Fable 5.2',
  'claude-fable-5-1': 'Claude Fable 5.1',
  'claude-fable-5': 'Claude Fable 5',
  'claude-opus-5-6': 'Claude Opus 5.6',
  'claude-opus-5-5': 'Claude Opus 5.5',
  'claude-opus-5': 'Claude Opus 5',
  'claude-opus-4-8': 'Claude Opus 4.8',
  'claude-opus-4-7': 'Claude Opus 4.7',
  'claude-opus-4-6': 'Claude Opus 4.6',
  'claude-sonnet-5-6': 'Claude Sonnet 5.6',
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
  'claude-sonnet-5': 'Claude Sonnet 5',
  'claude-sonnet-4-6': 'Claude Sonnet 4.6',
  'claude-haiku-5-5': 'Claude Haiku 5.5',
  'claude-haiku-4-5': 'Claude Haiku 4.5',
  'claude-sonnet-4': 'Claude Sonnet 4',
  'claude-haiku-4': 'Claude Haiku 4',
  'llama-3.3-70b-versatile': 'Llama 3.3 70B',
  'llama-3.1-8b-instant': 'Llama 3.1 8B Instant',
  'qwen3.8-27b': 'Qwen 3.8 27B',
  'minimax-m2.7': 'MiniMax M2.7',
  'muse-spark-open': 'Muse Spark Open',
  'deepseek-flash': 'DeepSeek Flash',
  'deepseek-v4-pro': 'DeepSeek V4 Pro',
  'deepseek-chat': 'DeepSeek Chat',
  'deepseek-reasoner': 'DeepSeek Reasoner',
  'deepseek-r1': 'DeepSeek R1',
  'llama3.2': 'Llama 3.2',
  'qwen2.5:7b': 'Qwen 2.5 7B',
};

const DATE_SNAPSHOT_RE = /-\d{8}$/;

/** Resolves a human-friendly catalog name for a model ID, falling back to the raw ID when unknown. */
export function formatModelDisplayName(
  modelId: string,
  catalog?: ReadonlyArray<Pick<ModelInfo, 'id' | 'label'>>,
): string {
  const trimmed = modelId.trim();
  if (!trimmed) return modelId;
  if (catalog?.length) {
    const match = catalog.find((entry) => entry.id === trimmed);
    const catalogLabel = match?.label.trim();
    if (catalogLabel && catalogLabel !== trimmed) return catalogLabel;
  }
  const direct = MODEL_DISPLAY_NAMES[trimmed];
  if (direct) return direct;
  const slashIdx = trimmed.lastIndexOf('/');
  const bare = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
  if (MODEL_DISPLAY_NAMES[bare]) return MODEL_DISPLAY_NAMES[bare];
  // OpenRouter writes Claude versions with a dot: claude-sonnet-5.6.
  const undated = bare.replace(DATE_SNAPSHOT_RE, '').replace(/^(claude-.*\d)\.(\d+)$/, '$1-$2');
  return MODEL_DISPLAY_NAMES[undated] ?? trimmed;
}

export const windowNotice = {
  en: 'Fast · too little context space for Think',
  ru: 'Fast · для Think не хватило места в контексте',
  uk: 'Fast · для Think забракло місця в контексті',
};
