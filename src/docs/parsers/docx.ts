/**
 * DOCX parser using `fflate` + browser `DOMParser`.
 * Reads `word/document.xml` (+ `word/footnotes.xml`), maps heading styles to Markdown `#..######`,
 * flattens tables to Markdown pipe rows, and skips tracked deletions, hidden text, and comments.
 */
import { MAX_OFFICE_IMAGE_BYTES } from '../safety';
import { extractOoxmlParts, localName, parseSafeXml } from './ooxml';
import { truncateTextCleanly, type ParseTextResult } from './text';

const HEADING_STYLE_RE = /^(?:heading|заголовок|titre|überschrift)\s*([1-6])$/i;
const SHORT_HEADING_RE = /^h([1-6])$/i;

function getAttr(el: Element, attrLocal: string): string | null {
  for (const attr of Array.from(el.attributes)) {
    const name = attr.localName || attr.name;
    const colon = name.indexOf(':');
    const clean = colon >= 0 ? name.slice(colon + 1) : name;
    if (clean === attrLocal) return attr.value;
  }
  return null;
}

/** Child blocks, rows or cells, including those inside content controls (Word templates, Google Docs exports). */
function blockChildren(parent: Element): Element[] {
  return Array.from(parent.children).flatMap((child) => {
    const tag = localName(child);
    return tag === 'sdt' || tag === 'sdtContent' || tag === 'customXml' ? blockChildren(child) : [child];
  });
}

/** One line of text per paragraph of a table cell, nested tables included. */
function cellLines(cell: Element): string[] {
  return blockChildren(cell).flatMap((item) => {
    const tag = localName(item);
    if (tag === 'p') return [extractParagraphText(item).replace(/\s+/g, ' ')].filter(Boolean);
    return tag === 'tbl' || tag === 'tr' || tag === 'tc' ? cellLines(item) : [];
  });
}

function extractParagraphText(p: Element): string {
  const parts: string[] = [];
  const walk = (node: Element) => {
    const tag = localName(node);
    // Skip tracked deletions, comments, field instruction codes, and hidden runs.
    if (tag === 'del' || tag === 'delText' || tag === 'instrText' || tag === 'commentReference' || tag === 'pPr') {
      return;
    }
    if (tag === 'r') {
      // Check run properties for <w:vanish/> (hidden text).
      for (const child of Array.from(node.children)) {
        if (localName(child) === 'rPr') {
          for (const prop of Array.from(child.children)) {
            if (localName(prop) === 'vanish' && getAttr(prop, 'val') !== '0' && getAttr(prop, 'val') !== 'false') {
              return;
            }
          }
        }
      }
    }
    if (tag === 't') {
      parts.push(node.textContent ?? '');
      return;
    }
    if (tag === 'tab') {
      parts.push('\t');
      return;
    }
    if (tag === 'br' || tag === 'cr') {
      parts.push('\n');
      return;
    }
    for (const child of Array.from(node.children)) walk(child);
  };
  walk(p);
  return parts.join('').replace(/[ \t]+\n/g, '\n').trim();
}

function headingLevel(p: Element): number {
  for (const child of Array.from(p.children)) {
    if (localName(child) !== 'pPr') continue;
    for (const prop of Array.from(child.children)) {
      if (localName(prop) === 'pStyle') {
        const val = getAttr(prop, 'val')?.trim() ?? '';
        const match = HEADING_STYLE_RE.exec(val) ?? SHORT_HEADING_RE.exec(val);
        if (match) return Number(match[1]);
        if (/^title$/i.test(val)) return 1;
        if (/^subtitle$/i.test(val)) return 2;
      }
    }
  }
  return 0;
}

function extractTable(tbl: Element): string {
  const rows: string[][] = [];
  for (const child of blockChildren(tbl)) {
    if (localName(child) !== 'tr') continue;
    const cells: string[] = [];
    for (const cell of blockChildren(child)) {
      if (localName(cell) !== 'tc') continue;
      cells.push(cellLines(cell).join(' ').replace(/\|/g, '\\|'));
    }
    if (cells.some(Boolean)) rows.push(cells);
  }
  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  const normalizeRow = (r: string[]) =>
    `| ${Array.from({ length: colCount }, (_, i) => r[i] ?? '').join(' | ')} |`;
  const lines = [normalizeRow(rows[0]!)];
  if (rows.length > 1) {
    lines.push(`| ${Array.from({ length: colCount }, () => '---').join(' | ')} |`);
    for (let i = 1; i < rows.length; i++) lines.push(normalizeRow(rows[i]!));
  }
  return lines.join('\n');
}

export function parseDocx(bytes: Uint8Array): ParseTextResult {
  if (bytes.byteLength > MAX_OFFICE_IMAGE_BYTES) {
    return { ok: false, reason: 'too-large' };
  }
  const extracted = extractOoxmlParts(
    bytes,
    (path) => path === 'word/document.xml' || path === 'word/footnotes.xml',
  );
  if (!extracted.ok) return extracted;

  const docBytes = extracted.parts.get('word/document.xml');
  if (!docBytes) return { ok: false, reason: 'parse-error', detail: 'missing-document-xml' };

  const parsedDoc = parseSafeXml(docBytes);
  if (!parsedDoc.ok) return parsedDoc;

  const body = Array.from(parsedDoc.doc.documentElement.children).find((el) => localName(el) === 'body');
  if (!body) return { ok: false, reason: 'empty' };

  const blocks: string[] = [];
  for (const child of blockChildren(body)) {
    const tag = localName(child);
    if (tag === 'p') {
      const text = extractParagraphText(child);
      if (!text) continue;
      const level = headingLevel(child);
      blocks.push(level > 0 ? `${'#'.repeat(level)} ${text}` : text);
    } else if (tag === 'tbl') {
      const table = extractTable(child);
      if (table) blocks.push(table);
    }
  }

  // Optional footnotes.
  const footnotesBytes = extracted.parts.get('word/footnotes.xml');
  if (footnotesBytes) {
    const parsedFn = parseSafeXml(footnotesBytes);
    if (parsedFn.ok) {
      const fnLines: string[] = [];
      for (const fn of Array.from(parsedFn.doc.documentElement.children)) {
        if (localName(fn) !== 'footnote') continue;
        const type = getAttr(fn, 'type');
        if (type === 'separator' || type === 'continuationSeparator') continue;
        const paras = Array.from(fn.children)
          .filter((el) => localName(el) === 'p')
          .map(extractParagraphText)
          .filter(Boolean);
        if (paras.length) fnLines.push(paras.join(' '));
      }
      if (fnLines.length) {
        blocks.push(`## Footnotes\n\n${fnLines.join('\n')}`);
      }
    }
  }

  const raw = blocks.join('\n\n').trim();
  if (!raw) return { ok: false, reason: 'empty' };
  const { text, truncated } = truncateTextCleanly(raw);
  return {
    ok: true,
    text,
    truncated,
    warnings: truncated ? ['text-capped'] : [],
  };
}
