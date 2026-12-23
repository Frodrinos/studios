import type { ModelInfo } from '@/src/core/contracts';

/** The model for a new connection: the preset's default when the catalog has it, otherwise the closest listed one. */
export function initialModel(
  preset: { defaultModel: string; fallbackModels: ReadonlyArray<Pick<ModelInfo, 'id'>> },
  catalog: ReadonlyArray<Pick<ModelInfo, 'id'>>,
): string {
  const listed = new Set(catalog.map(({ id }) => id));
  return [preset.defaultModel, ...preset.fallbackModels.map(({ id }) => id)].find((id) => listed.has(id))
    ?? catalog[0]?.id ?? preset.defaultModel;
}

export function modelMetadata(id: string, label: unknown, limit: unknown): ModelInfo {
  return {
    id,
    label: typeof label === 'string' && label.trim() ? label.trim() : id,
    ...(typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0 ? { contextTokens: limit } : {}),
  };
}

export function modelDescription(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  const description = value.trim().replace(/\s+/g, ' ');
  if (!description) return;
  if (description.length <= 180) return description;
  const prefix = description.slice(0, 179);
  const boundary = prefix.lastIndexOf(' ');
  return `${boundary > 0 ? prefix.slice(0, boundary) : prefix}…`;
}
