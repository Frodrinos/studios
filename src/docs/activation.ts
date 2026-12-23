/**
 * Session-scoped activation state for Context documents (`chrome.storage.session`).
 *
 * Rules:
 * - Active set lives in `chrome.storage.session`, so it clears automatically on browser restart.
 * - First activation per connection requires an inline confirmation bound to `{ setId, connectionIdentity }`.
 * - Switching connection or account auto-pauses context (`enabled: false`, `needsConfirm: true`)
 *   until re-confirmed for the new connection.
 * - Withdrawing consent or removing the active connection turns context off (`null`).
 * - All mutations (including reconciliation & store sync) are serialized behind a single lock,
 *   and every IndexedDB read that feeds a write happens inside that lock, so a write always
 *   reflects the latest record and the latest set revision.
 * - Reads (`getContextActivation`, `getContextGeneration`) never trigger writes.
 * - Content scripts never read the session record directly; `PublicSettings` receives only
 *   `ActiveContextSummary` (`name`, `docCount`, `enabled`, `needsConfirm`).
 */
import { storage, type WxtStorageItem } from '#imports';
import { connectionIdentity, settingsGate } from '@/src/core/consent';
import type { ActiveContextSummary, Settings } from '@/src/core/contracts';
import type { ContextActivationBridge } from '@/src/core/settings-bridge';
import type { DocsStore } from './store';
import type { ContextActivationRecord, ContextDocumentRecord, ContextSetRecord } from './types';

let activationItem: WxtStorageItem<ContextActivationRecord | null, Record<string, unknown>> | null = null;
let confirmedItem: WxtStorageItem<string[], Record<string, unknown>> | null = null;
let generationItem: WxtStorageItem<number, Record<string, unknown>> | null = null;

/** Single in-process mutex serializing every activation mutation & reconciliation. */
let activationQueue: Promise<unknown> = Promise.resolve();

function withActivationLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = activationQueue.then(fn, fn);
  activationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function getActivationItem() {
  activationItem ??= storage.defineItem<ContextActivationRecord | null>('session:contextActivation', {
    fallback: null,
  });
  return activationItem;
}

function getConfirmedItem() {
  confirmedItem ??= storage.defineItem<string[]>('session:contextConfirmedConnections', {
    fallback: [],
  });
  return confirmedItem;
}

function getGenerationItem() {
  generationItem ??= storage.defineItem<number>('session:contextGeneration', {
    fallback: 0,
  });
  return generationItem;
}

async function bumpGeneration(existingRecordGen?: number): Promise<number> {
  const stored = await getGenerationItem().getValue();
  const base = Math.max(typeof stored === 'number' && Number.isFinite(stored) ? stored : 0, existingRecordGen ?? 0);
  const next = base + 1;
  await getGenerationItem().setValue(next);
  return next;
}

function normalizeRecord(value: unknown): ContextActivationRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Partial<ContextActivationRecord>;
  if (
    typeof raw.setId !== 'string' ||
    !raw.setId ||
    typeof raw.setName !== 'string' ||
    typeof raw.revision !== 'number' ||
    typeof raw.enabledDocCount !== 'number' ||
    typeof raw.approxTokens !== 'number' ||
    typeof raw.enabled !== 'boolean' ||
    typeof raw.confirmedConnection !== 'string' ||
    typeof raw.updatedAt !== 'number'
  ) {
    return null;
  }
  const generation = typeof raw.generation === 'number' && Number.isFinite(raw.generation) ? raw.generation : 0;
  return {
    setId: raw.setId,
    setName: raw.setName,
    revision: raw.revision,
    enabledDocCount: raw.enabledDocCount,
    approxTokens: raw.approxTokens,
    enabled: raw.needsConfirm === true ? false : raw.enabled,
    confirmedConnection: raw.confirmedConnection,
    ...(raw.needsConfirm === true ? { needsConfirm: true } : {}),
    generation,
    updatedAt: raw.updatedAt,
  };
}

/** Projects the trusted session record down to the minimal summary safe for content scripts. */
export function toActiveContextSummary(record: ContextActivationRecord | null): ActiveContextSummary | null {
  if (!record) return null;
  return {
    name: record.setName,
    docCount: record.enabledDocCount,
    enabled: record.needsConfirm ? false : record.enabled,
    ...(record.needsConfirm ? { needsConfirm: true } : {}),
  };
}

/** Pure read — never triggers writes or store syncs. */
export async function getContextActivation(): Promise<ContextActivationRecord | null> {
  return normalizeRecord(await getActivationItem().getValue());
}

/** Pure read of the monotonic activation generation counter (increments on every mutation including Off). */
export async function getContextGeneration(): Promise<number> {
  const stored = await getGenerationItem().getValue();
  return typeof stored === 'number' && Number.isFinite(stored) ? stored : 0;
}

export function watchContextActivation(listener: (record: ContextActivationRecord | null) => void): () => void {
  return getActivationItem().watch((value) => listener(normalizeRecord(value)));
}

export async function isConnectionConfirmedForContext(connectionId: string): Promise<boolean> {
  const list = await getConfirmedItem().getValue();
  return Array.isArray(list) && list.includes(connectionId);
}

export async function markConnectionConfirmedForContext(connectionId: string): Promise<void> {
  const list = await getConfirmedItem().getValue();
  const next = Array.isArray(list) ? [...new Set([...list, connectionId])] : [connectionId];
  await getConfirmedItem().setValue(next.slice(-20));
}

export type ActivateContextResult =
  | { ok: true; record: ContextActivationRecord }
  | { ok: false; reason: 'no-connection' | 'consent-required' | 'needs-confirm' | 'not-found' };

/** The IndexedDB reads activation needs to stay aligned with the live set. */
export type ActivationStore = Pick<DocsStore, 'getSet' | 'listDocuments'>;

function summarizeSet(set: ContextSetRecord, docs: ContextDocumentRecord[]) {
  const enabledDocs = docs.filter((d) => d.enabled);
  return {
    setId: set.id,
    setName: set.name,
    revision: set.revision,
    enabledDocCount: enabledDocs.length,
    approxTokens: enabledDocs.reduce((sum, d) => sum + d.approxTokens, 0),
  };
}

/** Reads a set and its documents; `null` when the set no longer exists. */
async function readLiveSet(store: ActivationStore, setId: string) {
  const set = await store.getSet(setId).catch(() => null);
  if (!set) return null;
  const docs = await store.listDocuments(set.id).catch(() => [] as ContextDocumentRecord[]);
  return { set, docs };
}

export function activateContextSet(params: {
  set: ContextSetRecord;
  docs: ContextDocumentRecord[];
  settings: Pick<Settings, 'provider' | 'consents'>;
  /**
   * Connection identity explicitly confirmed by the user in the UI for this set.
   * Re-compared under the lock against live `connectionIdentity(settings.provider)` —
   * any mismatch fails closed with `needs-confirm` so the UI re-prompts.
   */
  confirmConnectionIdentity?: string;
  /** @deprecated Legacy boolean flag only honored in unit tests that do not supply an identity. */
  confirmConnection?: boolean;
  /** Optional fresh settings reader re-evaluated inside the lock to prevent confirm races. */
  getFreshSettings?: () => Promise<Pick<Settings, 'provider' | 'consents'>>;
  /** When given, the set and its documents are re-read inside the lock so the record holds the live revision. */
  store?: ActivationStore;
}): Promise<ActivateContextResult> {
  return withActivationLock(async () => {
    const { confirmConnectionIdentity, confirmConnection, getFreshSettings, store } = params;
    let { set, docs } = params;
    if (store) {
      const live = await readLiveSet(store, set.id);
      if (!live) return { ok: false, reason: 'not-found' };
      ({ set, docs } = live);
    }
    const settings = getFreshSettings ? await getFreshSettings() : params.settings;
    const gate = settingsGate(settings);
    if (gate === 'no-connection' || !settings.provider) return { ok: false, reason: 'no-connection' };
    if (gate === 'consent-required') return { ok: false, reason: 'consent-required' };

    const connId = connectionIdentity(settings.provider);

    if (confirmConnectionIdentity !== undefined) {
      // Bound confirmation must match the exact live connection identity under the lock.
      if (confirmConnectionIdentity !== connId) {
        return { ok: false, reason: 'needs-confirm' };
      }
      await markConnectionConfirmedForContext(connId);
    } else if (confirmConnection === true) {
      await markConnectionConfirmedForContext(connId);
    } else {
      const alreadyConfirmed = await isConnectionConfirmedForContext(connId);
      if (!alreadyConfirmed) {
        return { ok: false, reason: 'needs-confirm' };
      }
    }

    const current = await getContextActivation();
    const generation = await bumpGeneration(current?.generation);
    const record: ContextActivationRecord = {
      ...summarizeSet(set, docs),
      enabled: true,
      confirmedConnection: connId,
      generation,
      updatedAt: Date.now(),
    };
    await getActivationItem().setValue(record);
    return { ok: true, record };
  });
}

export function deactivateContextSet(): Promise<void> {
  return withActivationLock(async () => {
    const current = await getContextActivation();
    await bumpGeneration(current?.generation);
    await getActivationItem().setValue(null);
  });
}

/**
 * Toggles pause/resume for the active set. Resuming is allowed only when the active connection
 * still has granted consent and matches the confirmed connection identity. With `store`, resuming
 * also re-reads the set so the record picks up edits made while paused (or turns off if it is gone).
 */
export function setContextEnabled(
  enabled: boolean,
  settings: Pick<Settings, 'provider' | 'consents'>,
  store?: ActivationStore,
): Promise<ContextActivationRecord | null> {
  return withActivationLock(async () => {
    const current = await getContextActivation();
    if (!current) return null;
    if (!enabled) {
      if (!current.enabled) return current;
      const generation = await bumpGeneration(current.generation);
      const next: ContextActivationRecord = { ...current, enabled: false, generation, updatedAt: Date.now() };
      await getActivationItem().setValue(next);
      return next;
    }
    if (settingsGate(settings) !== 'active' || !settings.provider) return current;
    const connId = connectionIdentity(settings.provider);
    if (current.needsConfirm || current.confirmedConnection !== connId) {
      return current;
    }
    if (current.enabled) return current;
    let summary = {};
    if (store) {
      const live = await readLiveSet(store, current.setId);
      if (!live) {
        await bumpGeneration(current.generation);
        await getActivationItem().setValue(null);
        return null;
      }
      summary = summarizeSet(live.set, live.docs);
    }
    const generation = await bumpGeneration(current.generation);
    const next: ContextActivationRecord = { ...current, ...summary, enabled: true, generation, updatedAt: Date.now() };
    await getActivationItem().setValue(next);
    return next;
  });
}

/**
 * Reconciles session activation after any settings change:
 * - Consent withdrawal or removed active connection -> off (clears activation).
 * - Switching connection or account -> auto-pauses and checks first use for that identity.
 */
export function reconcileActivationOnSettingsChange(
  settings: Pick<Settings, 'provider' | 'consents'>,
): Promise<ContextActivationRecord | null> {
  return withActivationLock(async () => {
    const current = await getContextActivation();
    if (!current) return null;
    const gate = settingsGate(settings);
    if (gate !== 'active' || !settings.provider) {
      await bumpGeneration(current.generation);
      await getActivationItem().setValue(null);
      return null;
    }
    const connId = connectionIdentity(settings.provider);
    if (current.confirmedConnection !== connId || current.needsConfirm) {
      const confirmed = await isConnectionConfirmedForContext(connId);
      if (!confirmed && !current.enabled && current.needsConfirm) return current;
      const generation = await bumpGeneration(current.generation);
      const paused: ContextActivationRecord = {
        ...current,
        enabled: false,
        confirmedConnection: confirmed ? connId : current.confirmedConnection,
        needsConfirm: !confirmed,
        generation,
        updatedAt: Date.now(),
      };
      await getActivationItem().setValue(paused);
      return paused;
    }
    return current;
  });
}

/**
 * Keeps the session activation record aligned with IndexedDB after any set/document mutation.
 * Reads IndexedDB inside the write lock, so the record always ends up with the latest revision
 * and never overwrites a concurrent Pause, Off, withdrawal, or switch to another set.
 */
export function syncActivationWithStore(store: ActivationStore): Promise<ContextActivationRecord | null> {
  return withActivationLock(async () => {
    const latest = await getContextActivation();
    if (!latest) return null;
    const live = await readLiveSet(store, latest.setId);
    if (!live) {
      await bumpGeneration(latest.generation);
      await getActivationItem().setValue(null);
      return null;
    }
    const summary = summarizeSet(live.set, live.docs);
    if (
      latest.setName === summary.setName &&
      latest.revision === summary.revision &&
      latest.enabledDocCount === summary.enabledDocCount &&
      latest.approxTokens === summary.approxTokens
    ) {
      return latest;
    }
    const generation = await bumpGeneration(latest.generation);
    const next: ContextActivationRecord = { ...latest, ...summary, generation, updatedAt: Date.now() };
    await getActivationItem().setValue(next);
    return next;
  });
}

/**
 * Whether a document invalidation can change what an in-flight answer was sent with: one without a
 * set id (unknown scope) or one for the active set. Edits to other sets leave running answers alone.
 */
export function invalidationTouchesActiveSet(
  setId: string | undefined,
  active: Pick<ContextActivationRecord, 'setId'> | null,
): boolean {
  if (!active) return false;
  return setId === undefined || setId === active.setId;
}

/** Bridge consumed by `serveSettingsPort` to stream `activeContext` to meeting content scripts. */
export function createContextActivationBridge(
  getSettingsFn: () => Promise<Settings>,
  store?: ActivationStore,
): ContextActivationBridge {
  return {
    async get() {
      return toActiveContextSummary(await getContextActivation());
    },
    watch(listener) {
      return watchContextActivation((record) => listener(toActiveContextSummary(record)));
    },
    async setEnabled(enabled) {
      const settings = await getSettingsFn();
      await setContextEnabled(enabled, settings, store);
    },
  };
}
