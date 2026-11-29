/**
 * Dev-only: records the caption region's DOM changes with timestamps so real
 * calls can be replayed in tests (`test/fixtures/replay.ts`). Not part of the
 * production pipeline; import it only from dev builds.
 *
 * Usage from DevTools, in the content-script context:
 *   const rec = startCaptionRecorder();   // or { locate: () => $0 } if the region is not found
 *   …talk…
 *   downloadRecording(rec.stop());
 *
 * By default speaker names are replaced with "Speaker 1", "Speaker 2", … (the
 * localized "You" label is kept) and avatar URLs are dropped. Caption text is kept.
 */
import type { Timestamp } from '@/src/core/contracts';
import { findCaptionRegion, isSelfLabel, readCaptionBlocks } from './dom';

/** Text nodes have `text`; elements have `tag`, `attrs` and `children`. */
export type RecordedNode =
  | { id: number; tag: string; attrs: Record<string, string>; children: RecordedNode[] }
  | { id: number; text: string };

/** One DOM change. Node id 0 is the stage: whatever the caption region is attached to. */
export type RecordedOp =
  | { op: 'add'; parent: number; before: number | null; node: RecordedNode }
  | { op: 'remove'; id: number }
  | { op: 'text'; id: number; text: string }
  | { op: 'attr'; id: number; name: string; value: string | null };

interface RecordedStep {
  /** Milliseconds since the recording started. */
  t: number;
  ops: RecordedOp[];
}

export interface CaptionRecording {
  format: 'suflyor/caption-recording';
  version: 1;
  startedAt: Timestamp;
  userAgent: string;
  language: string;
  /** True when speaker names were replaced with placeholders. */
  anonymized: boolean;
  steps: RecordedStep[];
}

export interface CaptionRecorderOptions {
  /** Subtree observed for the region and its changes. Default: `document.body`. */
  root?: Node;
  /** Finds the caption region. Default: the adapter's lookup. */
  locate?: () => Element | null;
  now?: () => Timestamp;
  /**
   * Replace speaker names with "Speaker 1", "Speaker 2", … everywhere they occur.
   * Default true. Set to false only for local debugging; never commit such recordings.
   */
  anonymize?: boolean;
}

export interface CaptionRecorder {
  /** The recording so far; recording continues. */
  snapshot(): CaptionRecording;
  /** Stops recording and returns the result. */
  stop(): CaptionRecording;
}

const STAGE_ID = 0;
const REDACTED_ATTRIBUTES = new Set(['src', 'srcset']);

export function startCaptionRecorder(options: CaptionRecorderOptions = {}): CaptionRecorder {
  const root = options.root ?? document.body;
  const doc = root.ownerDocument ?? (root as Document);
  const locate = options.locate ?? (() => findCaptionRegion(doc));
  const now = options.now ?? Date.now;
  const startedAt = now();
  const steps: RecordedStep[] = [];
  const ids = new WeakMap<Node, number>();
  const parents = new WeakMap<Node, Node>();
  const children = new WeakMap<Node, Node[]>();
  let nextId = STAGE_ID + 1;
  let region: Element | null = null;
  const anonymize = options.anonymize ?? true;
  /** Real speaker name -> placeholder, in order of first appearance. */
  const speakers = new Map<string, string>();

  const recordable = (parent: Node): Node[] =>
    [...parent.childNodes].filter((n) => n.nodeType === Node.ELEMENT_NODE || n.nodeType === Node.TEXT_NODE);

  const attrValue = (name: string, value: string): string => (REDACTED_ATTRIBUTES.has(name) ? '' : value);

  const serialize = (node: Node, parent: Node | null): RecordedNode => {
    const id = nextId++;
    ids.set(node, id);
    if (parent) parents.set(node, parent);
    if (node.nodeType === Node.TEXT_NODE) return { id, text: node.nodeValue ?? '' };
    const element = node as Element;
    const attrs: Record<string, string> = {};
    for (const { name, value } of element.attributes) attrs[name] = attrValue(name, value);
    const kids = recordable(element);
    children.set(element, kids);
    return { id, tag: element.localName, attrs, children: kids.map((kid) => serialize(kid, element)) };
  };

  const forget = (node: Node) => {
    ids.delete(node);
    for (const kid of children.get(node) ?? []) forget(kid);
    children.delete(node);
  };

  const remove = (node: Node, ops: RecordedOp[]) => {
    const id = ids.get(node);
    if (id === undefined) return;
    ops.push({ op: 'remove', id });
    forget(node);
  };

  const syncChildren = (parent: Node, ops: RecordedOp[]) => {
    const parentId = ids.get(parent);
    if (parentId === undefined || parentId === STAGE_ID) return;
    const before = (children.get(parent) ?? []).filter((n) => ids.has(n) && parents.get(n) === parent);
    const after = recordable(parent);
    const afterSet = new Set(after);
    // Nodes still present in their old relative order are kept; the rest is (re)added.
    const kept = new Set<Node>();
    const stayed = before.filter((n) => afterSet.has(n));
    for (const node of after) if (node === stayed[kept.size]) kept.add(node);
    for (const node of before) if (!kept.has(node)) remove(node, ops);
    for (let i = after.length - 1; i >= 0; i--) {
      const node = after[i]!;
      if (kept.has(node)) continue;
      remove(node, ops); // moved here from another parent
      const next = after[i + 1];
      ops.push({ op: 'add', parent: parentId, before: next ? ids.get(next)! : null, node: serialize(node, parent) });
    }
    children.set(parent, after);
  };

  const handle = (records: MutationRecord[]) => {
    const ops: RecordedOp[] = [];
    if (region && !region.isConnected) {
      remove(region, ops);
      region = null;
    }
    if (!region) {
      region = locate();
      if (region) ops.push({ op: 'add', parent: STAGE_ID, before: null, node: serialize(region, null) });
    } else {
      const inside = records.filter((r) => region!.contains(r.target));
      for (const r of inside) if (r.type === 'childList') syncChildren(r.target, ops);
      const changed = new Set<Node>();
      for (const r of inside) {
        const id = ids.get(r.target);
        if (id === undefined) continue;
        if (r.type === 'characterData' && !changed.has(r.target)) {
          changed.add(r.target);
          ops.push({ op: 'text', id, text: r.target.nodeValue ?? '' });
        } else if (r.type === 'attributes' && r.attributeName) {
          const value = (r.target as Element).getAttribute(r.attributeName);
          ops.push({ op: 'attr', id, name: r.attributeName, value: value === null ? null : attrValue(r.attributeName, value) });
        }
      }
    }
    if (ops.length > 0) steps.push({ t: now() - startedAt, ops });
    if (region?.isConnected) {
      for (const { speaker } of readCaptionBlocks(region)) {
        if (!isSelfLabel(speaker) && !speakers.has(speaker)) speakers.set(speaker, `Speaker ${speakers.size + 1}`);
      }
    }
  };

  const observer = new MutationObserver(handle);
  observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true });
  handle([]);

  const snapshot = (): CaptionRecording => ({
    format: 'suflyor/caption-recording',
    version: 1,
    startedAt,
    userAgent: navigator.userAgent,
    language: doc.documentElement?.lang ?? '',
    anonymized: anonymize,
    steps: anonymize ? replaceNames(structuredClone(steps), speakers) : structuredClone(steps),
  });

  return {
    snapshot,
    stop() {
      handle(observer.takeRecords());
      observer.disconnect();
      return snapshot();
    },
  };
}

/**
 * Replaces each name in text nodes and attribute values (alt, aria-label, …), longest
 * first, as a whole word with any whitespace between its parts.
 */
function replaceNames(steps: RecordedStep[], names: Map<string, string>): RecordedStep[] {
  const rules = [...names]
    .sort(([a], [b]) => b.length - a.length)
    .map(([name, alias]) => {
      const words = name.split(' ').map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      return [new RegExp(`(?<![\\p{L}\\p{N}])${words.join('\\s+')}(?![\\p{L}\\p{N}])`, 'gu'), alias] as const;
    });
  const scrub = (value: string) => rules.reduce((result, [pattern, alias]) => result.replace(pattern, alias), value);
  const scrubNode = (node: RecordedNode): void => {
    if ('text' in node) {
      node.text = scrub(node.text);
      return;
    }
    for (const name of Object.keys(node.attrs)) node.attrs[name] = scrub(node.attrs[name]!);
    node.children.forEach(scrubNode);
  };
  for (const { ops } of steps) {
    for (const op of ops) {
      if (op.op === 'add') scrubNode(op.node);
      else if (op.op === 'text') op.text = scrub(op.text);
      else if (op.op === 'attr' && op.value !== null) op.value = scrub(op.value);
    }
  }
  return steps;
}

/** Saves a recording as a JSON file via a temporary download link. */
export function downloadRecording(recording: CaptionRecording, filename?: string): void {
  const stamp = new Date(recording.startedAt).toISOString().replace(/[:.]/g, '-');
  const url = URL.createObjectURL(new Blob([JSON.stringify(recording)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename ?? `meet-captions-${stamp}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
