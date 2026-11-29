import {
  emptyGeminiQuotaSnapshot,
  getGeminiQuota,
  watchGeminiQuota,
  type GeminiQuotaSnapshot,
} from '@/src/providers/gemini-fallback';

export interface GeminiQuotaStoreAdapter {
  get(): Promise<GeminiQuotaSnapshot>;
  watch(listener: (snapshot: GeminiQuotaSnapshot) => void): () => void;
}

export const defaultGeminiQuotaStore: GeminiQuotaStoreAdapter = {
  get: () => getGeminiQuota(),
  watch: (listener) => watchGeminiQuota(listener),
};

export { emptyGeminiQuotaSnapshot };
