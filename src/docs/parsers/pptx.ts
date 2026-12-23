/**
 * PPTX parser using `fflate` + browser `DOMParser`.
 * Reads visible slides in presentation order plus matching speaker notes; skips hidden slides
 * (`show="0"`) and comments.
 */
import type { ParsedSlide } from '../chunker';
import { MAX_OFFICE_IMAGE_BYTES } from '../safety';
import { MAX_DOC_TEXT_CHARS } from '../store';
import type { SkipReason } from '../types';
import { extractOoxmlParts, localName, parseSafeXml } from './ooxml';

const MAX_SLIDES = 150;
const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export type ParsePptxResult =
  | { ok: true; text: string; slides: ParsedSlide[]; truncated: boolean; warnings: string[] }
  | { ok: false; reason: SkipReason; detail?: string };

function getAttr(el: Element, attrLocal: string): string | null {
  const want = attrLocal.toLowerCase();
  for (const attr of Array.from(el.attributes)) {
    const name = attr.localName || attr.name;
    const colon = name.indexOf(':');
    const clean = (colon >= 0 ? name.slice(colon + 1) : name).toLowerCase();
    if (clean === want) return attr.value;
  }
  return null;
}

/** Collects XML namespace prefixes bound to `REL_NS` on `el` and its ancestors. */
function findRelPrefixes(el: Element): Set<string> {
  const prefixes = new Set<string>();
  let cur: Element | null = el;
  while (cur) {
    for (const attr of Array.from(cur.attributes)) {
      const lower = attr.name.toLowerCase();
      if (lower.startsWith('xmlns:') && attr.value === REL_NS) {
        prefixes.add(lower.slice('xmlns:'.length));
      }
    }
    cur = cur.parentElement;
  }
  return prefixes;
}

/** Resolves an OOXML relationship reference (`r:id`) strictly by relationship namespace, never bare `id`. */
function getRelId(el: Element): string | null {
  const byNs = typeof el.getAttributeNS === 'function' ? el.getAttributeNS(REL_NS, 'id') : null;
  if (byNs) return byNs;
  for (const attr of Array.from(el.attributes)) {
    if (attr.namespaceURI === REL_NS && (attr.localName?.toLowerCase() === 'id' || attr.name.toLowerCase().endsWith(':id'))) {
      return attr.value;
    }
  }
  // Fallback for DOM parsers (like happy-dom) that keep prefix on `attr.name` without `namespaceURI`:
  // match ONLY prefixes explicitly bound to REL_NS on an ancestor (never bare `id`).
  const relPrefixes = findRelPrefixes(el);
  for (const attr of Array.from(el.attributes)) {
    const lower = attr.name.toLowerCase();
    const colon = lower.indexOf(':');
    if (colon > 0 && lower.slice(colon + 1) === 'id' && relPrefixes.has(lower.slice(0, colon))) {
      return attr.value;
    }
  }
  return null;
}

function isSlideRelType(type: string): boolean {
  const lower = type.toLowerCase();
  return lower.endsWith('/slide') || lower.endsWith('/relationships/slide');
}

function isNotesSlideRelType(type: string): boolean {
  const lower = type.toLowerCase();
  return lower.endsWith('/notesslide') || lower.endsWith('/relationships/notesslide');
}

function resolveRelTarget(baseDir: string, target: string): string {
  const parts = [...baseDir.split('/').filter(Boolean), ...target.replace(/\\/g, '/').split('/')];
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

function parseRels(bytes: Uint8Array | undefined, baseDir: string): Map<string, { type: string; target: string }> {
  const map = new Map<string, { type: string; target: string }>();
  if (!bytes) return map;
  const parsed = parseSafeXml(bytes);
  if (!parsed.ok) return map;
  for (const rel of Array.from(parsed.doc.documentElement.children)) {
    if (localName(rel).toLowerCase() !== 'relationship') continue;
    const id = getAttr(rel, 'Id');
    const type = getAttr(rel, 'Type') ?? '';
    const target = getAttr(rel, 'Target') ?? '';
    const targetMode = getAttr(rel, 'TargetMode');
    if (!id || !target || targetMode === 'External') continue;
    map.set(id, { type, target: resolveRelTarget(baseDir, target) });
  }
  return map;
}

function extractParagraphsFromContainer(root: Element): string[] {
  const lines: string[] = [];
  const walk = (el: Element) => {
    const tag = localName(el);
    if (tag === 'p') {
      const textParts: string[] = [];
      const collect = (node: Element) => {
        const nTag = localName(node);
        if (nTag === 't') textParts.push(node.textContent ?? '');
        else if (nTag === 'br') textParts.push('\n');
        else if (nTag === 'tab') textParts.push('\t');
        else {
          for (const c of Array.from(node.children)) collect(c);
        }
      };
      collect(el);
      const text = textParts.join('').trim();
      if (text) lines.push(text);
      return;
    }
    for (const c of Array.from(el.children)) walk(c);
  };
  walk(root);
  return lines;
}

function findSlideTitle(doc: Document): string | undefined {
  const shapes = Array.from(doc.getElementsByTagName('*')).filter((el) => localName(el) === 'sp');
  for (const sp of shapes) {
    const ph = Array.from(sp.getElementsByTagName('*')).find((el) => localName(el) === 'ph');
    const type = ph ? getAttr(ph, 'type') : null;
    if (type === 'title' || type === 'ctrTitle') {
      const lines = extractParagraphsFromContainer(sp);
      if (lines.length) return lines.join(' ').slice(0, 120);
    }
  }
  return undefined;
}

function slideNumberFromPath(path: string): number {
  const match = /slide(\d+)\.xml$/i.exec(path);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

export function parsePptx(bytes: Uint8Array): ParsePptxResult {
  if (bytes.byteLength > MAX_OFFICE_IMAGE_BYTES) {
    return { ok: false, reason: 'too-large' };
  }
  const extracted = extractOoxmlParts(bytes, (path) => {
    if (path === 'ppt/presentation.xml' || path === 'ppt/_rels/presentation.xml.rels') return true;
    if (/^ppt\/slides\/slide\d+\.xml$/i.test(path)) return true;
    if (/^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/i.test(path)) return true;
    if (/^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(path)) return true;
    return false;
  });
  if (!extracted.ok) return extracted;

  const { parts } = extracted;
  let slidePaths: string[] = [];

  // Resolve canonical slide order via presentation.xml + presentation.xml.rels.
  // When presentation.xml is present, follow ONLY slides it references (never pull in unreferenced slides).
  const presBytes = parts.get('ppt/presentation.xml');
  const presRels = parseRels(parts.get('ppt/_rels/presentation.xml.rels'), 'ppt');
  if (presBytes) {
    const parsedPres = parseSafeXml(presBytes);
    if (!parsedPres.ok) return parsedPres;
    const sldIds = Array.from(parsedPres.doc.getElementsByTagName('*')).filter(
      (el) => localName(el).toLowerCase() === 'sldid',
    );
    const relIds: string[] = [];
    for (const sldId of sldIds) {
      const relId = getRelId(sldId);
      if (relId) relIds.push(relId);
    }
    // Some lightweight XML DOM implementations (e.g. happy-dom) drop `r:id` when bare `id` is
    // on the same element; after `parseSafeXml` validates well-formedness, extract `<prefix>:id`
    // strictly for prefixes explicitly bound to `REL_NS`.
    if (relIds.length === 0 && sldIds.length > 0) {
      const xmlText = new TextDecoder('utf-8').decode(presBytes);
      const prefixes = new Set<string>();
      for (const m of xmlText.matchAll(/xmlns:([A-Za-z_][\w.-]*)\s*=\s*["']([^"']+)["']/g)) {
        if (m[2] === REL_NS) prefixes.add(m[1]!);
      }
      if (prefixes.size > 0) {
        const prefixAlt = [...prefixes].map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
        const tagRe = /<(?:[A-Za-z_][\w.-]*:)?sldId\b([^>]*)\/?>/g;
        const attrRe = new RegExp(`(?:^|\\s)(?:${prefixAlt}):id\\s*=\\s*["']([^"']+)["']`);
        for (const tag of xmlText.matchAll(tagRe)) {
          const hit = attrRe.exec(tag[1] ?? '');
          if (hit?.[1]) relIds.push(hit[1]);
        }
      }
    }
    for (const relId of relIds) {
      const rel = presRels.get(relId);
      if (rel && (!rel.type || isSlideRelType(rel.type)) && parts.has(rel.target)) {
        slidePaths.push(rel.target);
      }
    }
  } else {
    // Minimal synthetic archive without presentation.xml: sort slideN.xml numerically.
    slidePaths = [...parts.keys()]
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => slideNumberFromPath(a) - slideNumberFromPath(b));
  }

  if (slidePaths.length === 0) return { ok: false, reason: 'empty' };

  const warnings: string[] = [];
  let truncated = false;
  if (slidePaths.length > MAX_SLIDES) {
    slidePaths = slidePaths.slice(0, MAX_SLIDES);
    truncated = true;
    warnings.push('pages-capped');
  }

  const slides: ParsedSlide[] = [];
  let totalChars = 0;

  for (let i = 0; i < slidePaths.length; i++) {
    const slidePath = slidePaths[i]!;
    const slideBytes = parts.get(slidePath);
    if (!slideBytes) continue;
    const parsedSlide = parseSafeXml(slideBytes);
    if (!parsedSlide.ok) continue;

    // Skip hidden slides (`<p:sld show="0">`).
    const root = parsedSlide.doc.documentElement;
    if (getAttr(root, 'show') === '0' || getAttr(root, 'show') === 'false') {
      continue;
    }

    const title = findSlideTitle(parsedSlide.doc);
    const bodyLines = extractParagraphsFromContainer(root);
    const bodyText = bodyLines.join('\n').trim();

    // Resolve matching speaker notes strictly via slide rels (never guess notesSlideN.xml).
    const slideFile = slidePath.split('/').at(-1)!;
    const slideRels = parseRels(parts.get(`ppt/slides/_rels/${slideFile}.rels`), 'ppt/slides');
    let notesPath: string | undefined;
    for (const rel of slideRels.values()) {
      if (isNotesSlideRelType(rel.type) && parts.has(rel.target)) {
        notesPath = rel.target;
        break;
      }
    }

    let notesText = '';
    if (notesPath) {
      const notesBytes = parts.get(notesPath);
      const parsedNotes = notesBytes ? parseSafeXml(notesBytes) : null;
      if (parsedNotes?.ok) {
        // Filter out slide-number-only placeholder lines in speaker notes.
        const noteLines = extractParagraphsFromContainer(parsedNotes.doc.documentElement).filter(
          (line) => !/^\d+$/.test(line.trim()),
        );
        notesText = noteLines.join('\n').trim();
      }
    }

    if (!bodyText && !notesText) continue;

    const slideChars = bodyText.length + notesText.length;
    if (totalChars + slideChars > MAX_DOC_TEXT_CHARS) {
      truncated = true;
      if (!warnings.includes('text-capped')) warnings.push('text-capped');
      break;
    }
    totalChars += slideChars;
    slides.push({
      slide: i + 1,
      ...(title ? { title } : {}),
      text: bodyText,
      ...(notesText ? { notes: notesText } : {}),
    });
  }

  if (slides.length === 0) return { ok: false, reason: 'empty' };

  const text = slides
    .map((s) => `## Slide ${s.slide}${s.title ? `: ${s.title}` : ''}\n${s.text}${s.notes ? `\n\nNotes: ${s.notes}` : ''}`)
    .join('\n\n');

  return { ok: true, text, slides, truncated, warnings };
}
