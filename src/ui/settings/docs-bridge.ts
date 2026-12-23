/**
 * Extension-page bridge for Context documents: wraps IndexedDB (`src/docs/store.ts`),
 * background activation/ingestion messages, and opening the compact upload helper window.
 */
import { browser } from '#imports';
import { consentDestination } from '@/src/core/consent';
import type { ProviderConfig } from '@/src/core/contracts';
import { watchContextActivation, type ActivateContextResult } from '@/src/docs/activation';
import { ingestInlineText } from '@/src/docs/ingest';
import { DOCS_PROGRESS_TYPE, type DocsProgressMessage } from '@/src/docs/messages';
import { filterStagingEntries } from '@/src/docs/safety';
import { getDocsStore, MAX_LIBRARY_TEXT_BYTES } from '@/src/docs/store';
import type {
  ContextActivationRecord,
  ContextDocumentRecord,
  ContextSetRecord,
  IngestProgress,
  IngestResult,
  LibraryStats,
  StagingFileEntry,
} from '@/src/docs/types';
import type { DocsUiStrings } from '@/src/ui/i18n/docs';
import { getProviderDisplayName } from '@/src/ui/provider-names';

export interface DocsActivationState {
  activation: ContextActivationRecord | null;
  confirmed: boolean;
}

export interface DocsUiBridge {
  listSets(): Promise<ContextSetRecord[]>;
  listDocuments(setId: string): Promise<ContextDocumentRecord[]>;
  createSet(name: string): Promise<ContextSetRecord>;
  renameSet(setId: string, name: string): Promise<ContextSetRecord>;
  deleteSet(setId: string): Promise<void>;
  toggleDocument(docId: string, enabled: boolean): Promise<void>;
  deleteDocument(docId: string): Promise<void>;
  deleteAllDocuments(): Promise<void>;
  addInlineNote(setId: string, title: string, text: string): Promise<ContextDocumentRecord>;
  getStats(): Promise<LibraryStats>;
  getActivation(): Promise<DocsActivationState>;
  activateSet(setId: string, confirmConnectionIdentity?: string): Promise<ActivateContextResult>;
  deactivateSet(): Promise<void>;
  setEnabled(enabled: boolean): Promise<ContextActivationRecord | null>;
  openUploadHelper(setId: string, mode: 'files' | 'folder'): Promise<void>;
  stageAndIngest(setId: string, files: StagingFileEntry[], jobId?: string): Promise<IngestResult>;
  cancelIngest(jobId: string): Promise<void>;
  onProgress(listener: (progress: IngestProgress) => void): () => void;
  watchActivation?(listener: (record: ContextActivationRecord | null) => void): () => void;
}

/** Formats the exact recipient name + origin (when custom/Ollama) for first-use confirmation. */
export function formatConfirmMessage(config: ProviderConfig, strings: DocsUiStrings): string {
  if (config.id === 'chrome-ai') return strings.confirmChromeAiMessage;
  const dest = consentDestination(config);
  const name = getProviderDisplayName(config.id);
  const recipient = dest.origin ? `${name} (${dest.origin})` : name;
  return dest.kind === 'local'
    ? strings.confirmLocalEndpointMessage(recipient)
    : strings.confirmCloudMessage(recipient);
}

async function sendBg<T>(message: Record<string, unknown>): Promise<T | null> {
  try {
    return (await browser.runtime.sendMessage(message)) as T;
  } catch {
    return null;
  }
}

export const defaultDocsUiBridge: DocsUiBridge = {
  async listSets() {
    try {
      return await getDocsStore().listSets();
    } catch {
      return [];
    }
  },
  async listDocuments(setId) {
    try {
      return await getDocsStore().listDocuments(setId);
    } catch {
      return [];
    }
  },
  async createSet(name) {
    const set = await getDocsStore().createSet(name);
    await sendBg({ type: 'suflyor/docs-invalidate', setId: set.id });
    return set;
  },
  async renameSet(setId, name) {
    const set = await getDocsStore().renameSet(setId, name);
    await sendBg({ type: 'suflyor/docs-invalidate', setId });
    return set;
  },
  async deleteSet(setId) {
    await getDocsStore().deleteSet(setId);
    await sendBg({ type: 'suflyor/docs-invalidate', setId });
  },
  async toggleDocument(docId, enabled) {
    const { set } = await getDocsStore().toggleDocument(docId, enabled);
    await sendBg({ type: 'suflyor/docs-invalidate', setId: set.id });
  },
  async deleteDocument(docId) {
    const { set } = await getDocsStore().deleteDocument(docId);
    await sendBg({ type: 'suflyor/docs-invalidate', setId: set?.id });
  },
  async deleteAllDocuments() {
    await getDocsStore().deleteAllDocuments();
    await sendBg({ type: 'suflyor/docs-deactivate' });
  },
  async addInlineNote(setId, title, text) {
    const { doc } = await ingestInlineText(getDocsStore(), setId, title, text);
    await sendBg({ type: 'suflyor/docs-invalidate', setId });
    return doc;
  },
  async getStats() {
    try {
      return await getDocsStore().getLibraryStats();
    } catch {
      return { totalBytes: 0, maxBytes: MAX_LIBRARY_TEXT_BYTES, setCount: 0, docCount: 0 };
    }
  },
  async getActivation() {
    const res = await sendBg<{ ok: boolean; activation: ContextActivationRecord | null; confirmed: boolean }>({
      type: 'suflyor/docs-get-activation',
    });
    return { activation: res?.activation ?? null, confirmed: res?.confirmed === true };
  },
  async activateSet(setId, confirmConnectionIdentity) {
    const res = await sendBg<ActivateContextResult>({
      type: 'suflyor/docs-activate',
      setId,
      ...(confirmConnectionIdentity !== undefined ? { confirmConnectionIdentity } : {}),
    });
    return res ?? { ok: false, reason: 'no-connection' };
  },
  async deactivateSet() {
    await sendBg({ type: 'suflyor/docs-deactivate' });
  },
  async setEnabled(enabled) {
    const res = await sendBg<{ ok: boolean; activation: ContextActivationRecord | null }>({
      type: 'suflyor/docs-set-enabled',
      enabled,
    });
    return res?.activation ?? null;
  },
  async openUploadHelper(setId, mode) {
    const url = browser.runtime.getURL(
      `/popup.html?upload=1&setId=${encodeURIComponent(setId)}&mode=${mode}` as '/',
    );
    try {
      await browser.windows.create({ url, type: 'popup', width: 420, height: 480 });
    } catch {
      await browser.tabs.create({ url });
    }
  },
  async stageAndIngest(setId, files, providedJobId) {
    const jobId = providedJobId ?? crypto.randomUUID();
    const { accepted, skipped: preSkipped } = filterStagingEntries(files);
    if (accepted.length === 0) {
      return { ok: true, jobId, setId, added: [], skipped: preSkipped };
    }
    const store = getDocsStore();
    await store.putStagingJob({
      jobId,
      setId,
      createdAt: Date.now(),
      files: accepted,
    });
    try {
      const res = await sendBg<IngestResult>({
        type: 'suflyor/docs-ingest',
        jobId,
        setId,
      });
      if (!res) {
        return {
          ok: false,
          jobId,
          setId,
          added: [],
          skipped: preSkipped,
          error: 'Could not reach background document parser.',
        };
      }
      return { ...res, skipped: [...preSkipped, ...res.skipped] };
    } finally {
      // Immediately purge staging job even if background crashed, failed, or cancelled.
      await store.deleteStagingJob(jobId).catch(() => {});
    }
  },
  async cancelIngest(jobId) {
    await sendBg({ type: 'suflyor/docs-ingest-cancel', jobId });
    await getDocsStore().deleteStagingJob(jobId).catch(() => {});
  },
  onProgress(listener) {
    const handler = (message: unknown) => {
      const msg = message as Partial<DocsProgressMessage> | null;
      if (msg?.type === DOCS_PROGRESS_TYPE && msg.progress) {
        listener(msg.progress);
      }
    };
    try {
      browser.runtime.onMessage.addListener(handler);
      return () => browser.runtime.onMessage.removeListener(handler);
    } catch {
      return () => {};
    }
  },
  watchActivation(listener) {
    try {
      return watchContextActivation(listener);
    } catch {
      return () => {};
    }
  },
};
