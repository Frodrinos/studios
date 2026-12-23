/**
 * Local IndexedDB store for Context documents (`suflyor/documents`, v1).
 * Completely separate from `suflyor/secrets` (src/core/credential-key.ts).
 * Uses Web Lock `suflyor/documents` to serialize mutations across popup, upload helper,
 * offscreen document, and background service worker.
 */
import type {
  ContextChunkRecord,
  ContextDocumentRecord,
  ContextSetRecord,
  IndexChunkInput,
  LibraryStats,
  StagingJobRecord,
} from './types';

export const DOCS_DB_NAME = 'suflyor/documents';
export const DOCS_DB_VERSION = 1;
export const DOCS_LOCK = 'suflyor/documents';

export const STORE_SETS = 'sets';
export const STORE_DOCUMENTS = 'documents';
export const STORE_CHUNKS = 'chunks';
export const STORE_STAGING = 'staging';

export const MAX_DOCS_PER_SET = 150;
export const MAX_SET_TEXT_BYTES = 10 * 1024 * 1024;
export const MAX_LIBRARY_TEXT_BYTES = 50 * 1024 * 1024;
export const MAX_DOC_TEXT_CHARS = 500_000;
export const STAGING_TTL_MS = 10 * 60 * 1000;

export type DocsStoreErrorCode = 'not-found' | 'set-limit' | 'library-limit' | 'quota-exceeded' | 'unavailable';

export class DocsStoreError extends Error {
  constructor(
    readonly code: DocsStoreErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DocsStoreError';
  }
}

export function withDocsLock<T>(run: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(DOCS_LOCK, run) : run();
}

function req<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function isQuotaError(cause: unknown): boolean {
  if (!cause || typeof cause !== 'object') return false;
  const name = (cause as { name?: unknown }).name;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED';
}

function mapError(cause: unknown): never {
  if (cause instanceof DocsStoreError) throw cause;
  if (isQuotaError(cause)) {
    throw new DocsStoreError('quota-exceeded', 'Browser storage quota exceeded while saving documents.');
  }
  throw new DocsStoreError('unavailable', cause instanceof Error ? cause.message : 'Document storage error');
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
}

function deleteByIndex(store: IDBObjectStore, indexName: string, key: IDBValidKey): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const request = store.index(indexName).openCursor(IDBKeyRange.only(key));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return resolve();
      cursor.delete();
      cursor.continue();
    };
    request.onerror = () => reject(request.error ?? new Error('IndexedDB cursor failed'));
  });
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function sanitizeSetName(name: string): string {
  const trimmed = name.trim().replace(/\s+/g, ' ');
  return trimmed.slice(0, 80) || 'Untitled set';
}

export interface SetIndexPayload {
  set: ContextSetRecord;
  docs: ContextDocumentRecord[];
  chunks: IndexChunkInput[];
}

export interface DocsStore {
  listSets(): Promise<ContextSetRecord[]>;
  getSet(setId: string): Promise<ContextSetRecord | null>;
  createSet(name: string): Promise<ContextSetRecord>;
  renameSet(setId: string, name: string): Promise<ContextSetRecord>;
  deleteSet(setId: string): Promise<boolean>;
  listDocuments(setId: string): Promise<ContextDocumentRecord[]>;
  addDocument(
    setId: string,
    doc: Omit<ContextDocumentRecord, 'setId'>,
    chunks: ReadonlyArray<Omit<ContextChunkRecord, 'setId' | 'docId'>>,
  ): Promise<{ set: ContextSetRecord; doc: ContextDocumentRecord }>;
  toggleDocument(docId: string, enabled: boolean): Promise<{ set: ContextSetRecord; doc: ContextDocumentRecord }>;
  deleteDocument(docId: string): Promise<{ set: ContextSetRecord | null; deleted: boolean }>;
  getSetChunksForIndex(setId: string): Promise<SetIndexPayload | null>;
  getLibraryStats(): Promise<LibraryStats>;
  deleteAllDocuments(): Promise<void>;
  putStagingJob(job: StagingJobRecord): Promise<void>;
  getStagingJob(jobId: string): Promise<StagingJobRecord | null>;
  deleteStagingJob(jobId: string): Promise<void>;
  sweepExpiredStagingJobs(now?: number): Promise<number>;
  close(): void;
}

export function createDocsStore(idbFactory?: IDBFactory, dbName = DOCS_DB_NAME): DocsStore {
  let dbPromise: Promise<IDBDatabase> | null = null;

  function openDb(): Promise<IDBDatabase> {
    if (dbPromise) return dbPromise;
    const factory = idbFactory ?? globalThis.indexedDB;
    if (!factory) {
      return Promise.reject(new DocsStoreError('unavailable', 'IndexedDB is not available in this context.'));
    }
    const promise = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(dbName, DOCS_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_SETS)) {
          db.createObjectStore(STORE_SETS, { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains(STORE_DOCUMENTS)) {
          const docs = db.createObjectStore(STORE_DOCUMENTS, { keyPath: 'id' });
          docs.createIndex('bySetId', 'setId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
          const chunks = db.createObjectStore(STORE_CHUNKS, { keyPath: 'id' });
          chunks.createIndex('bySetId', 'setId', { unique: false });
          chunks.createIndex('byDocId', 'docId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_STAGING)) {
          db.createObjectStore(STORE_STAGING, { keyPath: 'jobId' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          if (dbPromise === promise) dbPromise = null;
        };
        db.onclose = () => {
          if (dbPromise === promise) dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        if (dbPromise === promise) dbPromise = null;
        reject(new DocsStoreError('unavailable', request.error?.message || 'Could not open document database.'));
      };
      request.onblocked = () => {
        if (dbPromise === promise) dbPromise = null;
        reject(new DocsStoreError('unavailable', 'Document database upgrade is blocked.'));
      };
    });
    dbPromise = promise;
    return promise;
  }

  function close(): void {
    const current = dbPromise;
    dbPromise = null;
    if (current) {
      void current.then((db) => db.close(), () => {});
    }
  }

  async function withDb<T>(run: (db: IDBDatabase) => Promise<T>): Promise<T> {
    try {
      const db = await openDb();
      return await run(db);
    } catch (cause) {
      mapError(cause);
    }
  }

  return {
    async listSets() {
      return withDb(async (db) => {
        const tx = db.transaction(STORE_SETS, 'readonly');
        const sets = await req<ContextSetRecord[]>(tx.objectStore(STORE_SETS).getAll());
        await txDone(tx);
        return sets.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
      });
    },

    async getSet(setId) {
      return withDb(async (db) => {
        const tx = db.transaction(STORE_SETS, 'readonly');
        const set = await req<ContextSetRecord | undefined>(tx.objectStore(STORE_SETS).get(setId));
        await txDone(tx);
        return set ?? null;
      });
    },

    async createSet(name) {
      return withDocsLock(() =>
        withDb(async (db) => {
          const now = Date.now();
          const set: ContextSetRecord = {
            id: crypto.randomUUID(),
            name: sanitizeSetName(name),
            revision: 1,
            createdAt: now,
            updatedAt: now,
          };
          const tx = db.transaction(STORE_SETS, 'readwrite');
          tx.objectStore(STORE_SETS).put(set);
          await txDone(tx);
          return set;
        }),
      );
    },

    async renameSet(setId, name) {
      return withDocsLock(() =>
        withDb(async (db) => {
          const tx = db.transaction(STORE_SETS, 'readwrite');
          const store = tx.objectStore(STORE_SETS);
          const existing = await req<ContextSetRecord | undefined>(store.get(setId));
          if (!existing) throw new DocsStoreError('not-found', 'Document set not found.');
          const updated: ContextSetRecord = {
            ...existing,
            name: sanitizeSetName(name),
            revision: existing.revision + 1,
            updatedAt: Date.now(),
          };
          store.put(updated);
          await txDone(tx);
          return updated;
        }),
      );
    },

    async deleteSet(setId) {
      return withDocsLock(() =>
        withDb(async (db) => {
          const tx = db.transaction([STORE_SETS, STORE_DOCUMENTS, STORE_CHUNKS, STORE_STAGING], 'readwrite');
          const setsStore = tx.objectStore(STORE_SETS);
          const existing = await req<ContextSetRecord | undefined>(setsStore.get(setId));
          if (!existing) {
            await txDone(tx);
            return false;
          }
          setsStore.delete(setId);
          await deleteByIndex(tx.objectStore(STORE_DOCUMENTS), 'bySetId', setId);
          await deleteByIndex(tx.objectStore(STORE_CHUNKS), 'bySetId', setId);
          // Immediately purge any pending staging jobs targeting the deleted set.
          const stagingStore = tx.objectStore(STORE_STAGING);
          const allJobs = await req<StagingJobRecord[]>(stagingStore.getAll());
          for (const job of allJobs) {
            if (job.setId === setId) stagingStore.delete(job.jobId);
          }
          await txDone(tx);
          return true;
        }),
      );
    },

    async listDocuments(setId) {
      return withDb(async (db) => {
        const tx = db.transaction(STORE_DOCUMENTS, 'readonly');
        const docs = await req<ContextDocumentRecord[]>(
          tx.objectStore(STORE_DOCUMENTS).index('bySetId').getAll(IDBKeyRange.only(setId)),
        );
        await txDone(tx);
        return docs.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
      });
    },

    async addDocument(setId, docInput, chunkInputs) {
      return withDocsLock(() =>
        withDb(async (db) => {
          const tx = db.transaction([STORE_SETS, STORE_DOCUMENTS, STORE_CHUNKS], 'readwrite');
          const setsStore = tx.objectStore(STORE_SETS);
          const docsStore = tx.objectStore(STORE_DOCUMENTS);
          const chunksStore = tx.objectStore(STORE_CHUNKS);

          const set = await req<ContextSetRecord | undefined>(setsStore.get(setId));
          if (!set) throw new DocsStoreError('not-found', 'Document set not found.');

          const allDocs = await req<ContextDocumentRecord[]>(docsStore.getAll());
          const setDocs = allDocs.filter((d) => d.setId === setId);
          if (setDocs.length >= MAX_DOCS_PER_SET) {
            throw new DocsStoreError('set-limit', `A set can hold at most ${MAX_DOCS_PER_SET} documents.`);
          }

          const incomingBytes = chunkInputs.reduce((sum, c) => sum + utf8Bytes(c.text.slice(c.overlapPrefixChars)), 0);
          const docStoredBytes = (d: ContextDocumentRecord) => d.textBytes ?? d.textChars;
          const setBytes = setDocs.reduce((sum, d) => sum + docStoredBytes(d), 0);
          if (setBytes + incomingBytes > MAX_SET_TEXT_BYTES) {
            throw new DocsStoreError('set-limit', 'This set reached the 10 MB extracted text limit.');
          }
          const libraryBytes = allDocs.reduce((sum, d) => sum + docStoredBytes(d), 0);
          if (libraryBytes + incomingBytes > MAX_LIBRARY_TEXT_BYTES) {
            throw new DocsStoreError('library-limit', 'Your document library reached the 50 MB limit.');
          }

          const doc: ContextDocumentRecord = { ...docInput, setId, textBytes: incomingBytes };
          docsStore.put(doc);
          for (const chunk of chunkInputs) {
            chunksStore.put({ ...chunk, setId, docId: doc.id } satisfies ContextChunkRecord);
          }

          const updatedSet: ContextSetRecord = {
            ...set,
            revision: set.revision + 1,
            updatedAt: Date.now(),
          };
          setsStore.put(updatedSet);
          await txDone(tx);
          return { set: updatedSet, doc };
        }),
      );
    },

    async toggleDocument(docId, enabled) {
      return withDocsLock(() =>
        withDb(async (db) => {
          const tx = db.transaction([STORE_SETS, STORE_DOCUMENTS], 'readwrite');
          const setsStore = tx.objectStore(STORE_SETS);
          const docsStore = tx.objectStore(STORE_DOCUMENTS);
          const existing = await req<ContextDocumentRecord | undefined>(docsStore.get(docId));
          if (!existing) throw new DocsStoreError('not-found', 'Document not found.');
          const set = await req<ContextSetRecord | undefined>(setsStore.get(existing.setId));
          if (!set) throw new DocsStoreError('not-found', 'Document set not found.');

          const updatedDoc: ContextDocumentRecord = { ...existing, enabled };
          docsStore.put(updatedDoc);
          const updatedSet: ContextSetRecord = {
            ...set,
            revision: set.revision + 1,
            updatedAt: Date.now(),
          };
          setsStore.put(updatedSet);
          await txDone(tx);
          return { set: updatedSet, doc: updatedDoc };
        }),
      );
    },

    async deleteDocument(docId) {
      return withDocsLock(() =>
        withDb(async (db) => {
          const tx = db.transaction([STORE_SETS, STORE_DOCUMENTS, STORE_CHUNKS], 'readwrite');
          const setsStore = tx.objectStore(STORE_SETS);
          const docsStore = tx.objectStore(STORE_DOCUMENTS);
          const chunksStore = tx.objectStore(STORE_CHUNKS);

          const existing = await req<ContextDocumentRecord | undefined>(docsStore.get(docId));
          if (!existing) {
            await txDone(tx);
            return { set: null, deleted: false };
          }
          docsStore.delete(docId);
          await deleteByIndex(chunksStore, 'byDocId', docId);

          const set = await req<ContextSetRecord | undefined>(setsStore.get(existing.setId));
          let updatedSet: ContextSetRecord | null = null;
          if (set) {
            updatedSet = { ...set, revision: set.revision + 1, updatedAt: Date.now() };
            setsStore.put(updatedSet);
          }
          await txDone(tx);
          return { set: updatedSet, deleted: true };
        }),
      );
    },

    async getSetChunksForIndex(setId) {
      return withDb(async (db) => {
        const tx = db.transaction([STORE_SETS, STORE_DOCUMENTS, STORE_CHUNKS], 'readonly');
        const set = await req<ContextSetRecord | undefined>(tx.objectStore(STORE_SETS).get(setId));
        if (!set) {
          await txDone(tx);
          return null;
        }
        const docs = (
          await req<ContextDocumentRecord[]>(
            tx.objectStore(STORE_DOCUMENTS).index('bySetId').getAll(IDBKeyRange.only(setId)),
          )
        )
          .filter((doc) => doc.enabled)
          .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));

        const docMeta = new Map<string, { doc: ContextDocumentRecord; order: number }>();
        docs.forEach((doc, order) => docMeta.set(doc.id, { doc, order }));

        const rawChunks = await req<ContextChunkRecord[]>(
          tx.objectStore(STORE_CHUNKS).index('bySetId').getAll(IDBKeyRange.only(setId)),
        );
        await txDone(tx);

        const chunks: IndexChunkInput[] = [];
        for (const chunk of rawChunks) {
          const entry = docMeta.get(chunk.docId);
          if (!entry) continue;
          chunks.push({
            id: chunk.id,
            setId: chunk.setId,
            docId: chunk.docId,
            docTitle: entry.doc.title,
            docKind: entry.doc.kind,
            docOrder: entry.order,
            index: chunk.index,
            ...(chunk.heading ? { heading: chunk.heading } : {}),
            ...(chunk.location ? { location: chunk.location } : {}),
            text: chunk.text,
            overlapPrefixChars: chunk.overlapPrefixChars,
            approxTokens: chunk.approxTokens,
            tf: chunk.tf,
            tokenLen: chunk.tokenLen,
          });
        }
        chunks.sort((a, b) => (a.docOrder ?? 0) - (b.docOrder ?? 0) || a.index - b.index);
        return { set, docs, chunks };
      });
    },

    async getLibraryStats() {
      return withDb(async (db) => {
        const tx = db.transaction([STORE_SETS, STORE_DOCUMENTS], 'readonly');
        const [sets, docs] = await Promise.all([
          req<ContextSetRecord[]>(tx.objectStore(STORE_SETS).getAll()),
          req<ContextDocumentRecord[]>(tx.objectStore(STORE_DOCUMENTS).getAll()),
        ]);
        await txDone(tx);
        const totalBytes = docs.reduce((sum, d) => sum + (d.textBytes ?? d.textChars), 0);
        return {
          totalBytes,
          maxBytes: MAX_LIBRARY_TEXT_BYTES,
          setCount: sets.length,
          docCount: docs.length,
        };
      });
    },

    async deleteAllDocuments() {
      return withDocsLock(() =>
        withDb(async (db) => {
          const tx = db.transaction([STORE_SETS, STORE_DOCUMENTS, STORE_CHUNKS, STORE_STAGING], 'readwrite');
          tx.objectStore(STORE_SETS).clear();
          tx.objectStore(STORE_DOCUMENTS).clear();
          tx.objectStore(STORE_CHUNKS).clear();
          tx.objectStore(STORE_STAGING).clear();
          await txDone(tx);
        }),
      );
    },

    async putStagingJob(job) {
      return withDb(async (db) => {
        const tx = db.transaction(STORE_STAGING, 'readwrite');
        tx.objectStore(STORE_STAGING).put(job);
        await txDone(tx);
      });
    },

    async getStagingJob(jobId) {
      return withDb(async (db) => {
        const tx = db.transaction(STORE_STAGING, 'readonly');
        const job = await req<StagingJobRecord | undefined>(tx.objectStore(STORE_STAGING).get(jobId));
        await txDone(tx);
        return job ?? null;
      });
    },

    async deleteStagingJob(jobId) {
      return withDb(async (db) => {
        const tx = db.transaction(STORE_STAGING, 'readwrite');
        tx.objectStore(STORE_STAGING).delete(jobId);
        await txDone(tx);
      });
    },

    async sweepExpiredStagingJobs(now = Date.now()) {
      return withDb(async (db) => {
        const tx = db.transaction(STORE_STAGING, 'readwrite');
        const store = tx.objectStore(STORE_STAGING);
        const jobs = await req<StagingJobRecord[]>(store.getAll());
        let swept = 0;
        for (const job of jobs) {
          if (now - job.createdAt >= STAGING_TTL_MS) {
            store.delete(job.jobId);
            swept++;
          }
        }
        await txDone(tx);
        return swept;
      });
    },

    close,
  };
}

let defaultStore: DocsStore | null = null;

export function getDocsStore(): DocsStore {
  defaultStore ??= createDocsStore();
  return defaultStore;
}
