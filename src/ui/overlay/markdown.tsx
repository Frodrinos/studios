import { Fragment } from 'react';
import { MathSpan } from './math';

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'code'; value: string }
  | { type: 'math'; value: string; display?: boolean }
  | { type: 'sqrt'; value: string }
  | { type: 'sup'; value: string };

export type MarkdownBlock =
  | { type: 'reconstructed'; text: string }
  | { type: 'lead'; text: string }
  | { type: 'paragraph'; lines: string[] }
  | { type: 'ul'; items: string[]; emphasizeFirst?: boolean }
  | { type: 'ol'; items: string[]; emphasizeFirst?: boolean }
  | { type: 'code'; language: string; content: string; unclosed?: boolean }
  | { type: 'math-block'; content: string; unclosed?: boolean };

const RECONSTRUCTED_RE = /^≈(?:\s+(.*))?$/;
const UL_ITEM_RE = /^\s*[-*•]\s+(.*)$/;
const OL_ITEM_RE = /^\s*\d+[.)]\s+(.*)$/;
const HEADING_RE = /^#{1,6}\s+(.*)$/;
const FENCE_OPEN_RE = /^```([\w+-]*)\s*$/;
const FENCE_CLOSE_RE = /^```\s*$/;
const PLAIN_BASE_RE = /[A-Za-z0-9)\u0370-\u03FF]/;
const PLAIN_SUP_TOKEN_RE = /^-?[A-Za-z0-9]+/;

/** Extracts a leading `≈ <reconstructed question>` line from answer markdown, or null if absent. */
export function extractReconstructedQuestion(raw: string): string | null {
  const normalized = raw.replace(/\r\n/g, '\n');
  for (const line of normalized.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = RECONSTRUCTED_RE.exec(trimmed);
    return match ? (match[1] ?? '').trim() : null;
  }
  return null;
}

function findBalancedClose(text: string, openIdx: number, openCh: string, closeCh: string): number {
  let depth = 0;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '\n') return -1;
    if (ch === openCh) depth += 1;
    else if (ch === closeCh) {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function findClosingInlineDollar(text: string, startAfterOpen: number): number {
  // Pandoc/KaTeX rule: no whitespace right after opening '$'.
  if (startAfterOpen >= text.length || /\s/.test(text[startAfterOpen]!) || text[startAfterOpen] === '$') {
    return -1;
  }
  for (let i = startAfterOpen; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\n' || ch === '`') return -1;
    if (ch === '\\') {
      i += 1;
      continue;
    }
    if (ch === '$') {
      // Unescaped '$' cannot appear inside math: if it cannot close here (e.g. $5-$10 or $5 and $x$), abort.
      if (i === startAfterOpen || /\s/.test(text[i - 1]!) || /[0-9]/.test(text[i + 1] ?? '')) {
        return -1;
      }
      return i;
    }
  }
  return -1;
}

function findClosingDelim(text: string, from: number, delim: string): number {
  for (let i = from; i <= text.length - delim.length; i += 1) {
    if (text[i] === '\n') return -1;
    if (text.startsWith(delim, i)) return i;
  }
  return -1;
}

function pushText(nodes: InlineNode[], value: string): void {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last?.type === 'text') last.value += value;
  else nodes.push({ type: 'text', value });
}

/**
 * Parses inline bold, code, LaTeX math (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`), and plain-text math
 * (`x^2`, `sqrt(x)`) safely without crashing on unclosed streaming markers.
 */
export function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i]!;

    // 1. Inline code takes precedence over everything inside it.
    if (ch === '`') {
      const end = text.indexOf('`', i + 1);
      if (end > i + 1 && !text.slice(i + 1, end).includes('\n')) {
        nodes.push({ type: 'code', value: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // 2. Backslash sequences: \(...\), \[...\], or escaped \$.
    if (ch === '\\') {
      const next = text[i + 1];
      if (next === '$') {
        pushText(nodes, '$');
        i += 2;
        continue;
      }
      if (next === '(') {
        const end = findClosingDelim(text, i + 2, '\\)');
        if (end > i + 2) {
          const content = text.slice(i + 2, end).trim();
          if (content) nodes.push({ type: 'math', value: content });
          i = end + 2;
          continue;
        }
      }
      if (next === '[') {
        const end = findClosingDelim(text, i + 2, '\\]');
        if (end > i + 2) {
          const content = text.slice(i + 2, end).trim();
          if (content) nodes.push({ type: 'math', value: content, display: true });
          i = end + 2;
          continue;
        }
      }
    }

    // 3. Dollar-delimited math: $$...$$ or $...$ (ignoring currency like $5 or $5-$10).
    if (ch === '$') {
      if (text[i + 1] === '$') {
        const end = findClosingDelim(text, i + 2, '$$');
        if (end > i + 2) {
          const content = text.slice(i + 2, end).trim();
          if (content) nodes.push({ type: 'math', value: content, display: true });
          i = end + 2;
          continue;
        }
      } else {
        const end = findClosingInlineDollar(text, i + 1);
        if (end > i + 1) {
          nodes.push({ type: 'math', value: text.slice(i + 1, end) });
          i = end + 1;
          continue;
        }
      }
    }

    // 4. Bold (**...** or __...__)
    if ((ch === '*' && text[i + 1] === '*') || (ch === '_' && text[i + 1] === '_')) {
      const marker = ch + ch;
      const end = text.indexOf(marker, i + 2);
      if (end > i + 2 && !text.slice(i + 2, end).includes('\n')) {
        nodes.push({ type: 'bold', value: text.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // 5. Plain-text sqrt(...) outside code and math (not a property access like Math.sqrt(x)).
    if (
      ch === 's' &&
      text.startsWith('sqrt(', i) &&
      (i === 0 || !/[A-Za-z0-9_.]/.test(text[i - 1]!))
    ) {
      const close = findBalancedClose(text, i + 4, '(', ')');
      if (close > i + 5) {
        const inner = text.slice(i + 5, close).trim();
        if (inner) {
          nodes.push({ type: 'sqrt', value: inner });
          i = close + 1;
          continue;
        }
      }
    }

    // 6. Plain-text superscripts like x^2, 2^n, 10^-3, (a+b)^2, e^{x+1}.
    if (ch === '^' && i > 0 && PLAIN_BASE_RE.test(text[i - 1]!)) {
      const next = text[i + 1];
      if (next === '{' || next === '(') {
        const closeCh = next === '{' ? '}' : ')';
        const close = findBalancedClose(text, i + 1, next, closeCh);
        if (close > i + 2) {
          const inner = text.slice(i + 2, close).trim();
          if (inner) {
            nodes.push({ type: 'sup', value: inner });
            i = close + 1;
            continue;
          }
        }
      } else if (next) {
        const match = PLAIN_SUP_TOKEN_RE.exec(text.slice(i + 1));
        if (match) {
          nodes.push({ type: 'sup', value: match[0] });
          i += 1 + match[0].length;
          continue;
        }
      }
    }

    pushText(nodes, ch);
    i += 1;
  }

  return nodes;
}

function isStandaloneMathBlockStart(trimmed: string): '$$' | '\\[' | null {
  if (trimmed.startsWith('$$')) return '$$';
  if (trimmed.startsWith('\\[')) return '\\[';
  return null;
}

/**
 * Streaming-safe light markdown parser.
 * Supports bold, inline code, fenced code blocks (including unclosed ones),
 * inline/block math, unordered/ordered lists, paragraphs, and visually emphasized first line.
 */
export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const normalized = raw.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];

  let i = 0;
  let hasLead = false;

  while (i < lines.length) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();

    if (trimmed === '') {
      i += 1;
      continue;
    }

    if (blocks.length === 0 && !hasLead) {
      const reconstructedMatch = RECONSTRUCTED_RE.exec(trimmed);
      if (reconstructedMatch) {
        blocks.push({ type: 'reconstructed', text: (reconstructedMatch[1] ?? '').trim() });
        i += 1;
        continue;
      }
    }

    const fenceOpen = FENCE_OPEN_RE.exec(trimmed);
    if (fenceOpen) {
      const language = fenceOpen[1] ?? '';
      const codeLines: string[] = [];
      i += 1;
      let closed = false;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        if (FENCE_CLOSE_RE.test(current.trim())) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(current);
        i += 1;
      }
      blocks.push({
        type: 'code',
        language,
        content: codeLines.join('\n'),
        unclosed: !closed,
      });
      hasLead = true;
      continue;
    }

    // Standalone display math blocks: $$...$$ or \[...\] (single-line or multi-line).
    const mathDelim = isStandaloneMathBlockStart(trimmed);
    if (mathDelim) {
      const closeDelim = mathDelim === '$$' ? '$$' : '\\]';
      const afterOpen = trimmed.slice(2);
      const sameLineClose = afterOpen.indexOf(closeDelim);
      if (sameLineClose >= 0 && afterOpen.slice(sameLineClose + 2).trim() === '') {
        const content = afterOpen.slice(0, sameLineClose).trim();
        if (content) {
          blocks.push({ type: 'math-block', content });
          hasLead = true;
        }
        i += 1;
        continue;
      }
      if (sameLineClose === -1) {
        const mathLines: string[] = [];
        if (afterOpen.trim()) mathLines.push(afterOpen.trim());
        i += 1;
        let closed = false;
        while (i < lines.length) {
          const currentTrimmed = (lines[i] ?? '').trim();
          const closeIdx = currentTrimmed.indexOf(closeDelim);
          if (closeIdx >= 0) {
            const beforeClose = currentTrimmed.slice(0, closeIdx).trim();
            if (beforeClose) mathLines.push(beforeClose);
            closed = true;
            i += 1;
            break;
          }
          if (currentTrimmed) mathLines.push(currentTrimmed);
          i += 1;
        }
        const content = mathLines.join(' ').trim();
        if (content) {
          blocks.push({ type: 'math-block', content, ...(closed ? {} : { unclosed: true }) });
          hasLead = true;
        }
        continue;
      }
    }

    const ulMatch = UL_ITEM_RE.exec(line);
    if (ulMatch) {
      const items: string[] = [];
      const emphasizeFirst = !hasLead;
      hasLead = true;
      while (i < lines.length) {
        const m = UL_ITEM_RE.exec(lines[i] ?? '');
        if (!m) break;
        items.push((m[1] ?? '').trim());
        i += 1;
      }
      blocks.push({ type: 'ul', items, emphasizeFirst });
      continue;
    }

    const olMatch = OL_ITEM_RE.exec(line);
    if (olMatch) {
      const items: string[] = [];
      const emphasizeFirst = !hasLead;
      hasLead = true;
      while (i < lines.length) {
        const m = OL_ITEM_RE.exec(lines[i] ?? '');
        if (!m) break;
        items.push((m[1] ?? '').trim());
        i += 1;
      }
      blocks.push({ type: 'ol', items, emphasizeFirst });
      continue;
    }

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      const text = (headingMatch[1] ?? '').trim();
      if (!hasLead) {
        blocks.push({ type: 'lead', text });
        hasLead = true;
      } else {
        blocks.push({ type: 'paragraph', lines: [text] });
      }
      i += 1;
      continue;
    }

    // First non-empty plain line becomes the emphasized lead takeaway.
    if (!hasLead) {
      blocks.push({ type: 'lead', text: trimmed });
      hasLead = true;
      i += 1;
      continue;
    }

    const paragraphLines: string[] = [];
    while (i < lines.length) {
      const current = lines[i] ?? '';
      const currentTrimmed = current.trim();
      if (
        currentTrimmed === '' ||
        FENCE_OPEN_RE.test(currentTrimmed) ||
        isStandaloneMathBlockStart(currentTrimmed) !== null ||
        UL_ITEM_RE.test(current) ||
        OL_ITEM_RE.test(current) ||
        HEADING_RE.test(currentTrimmed)
      ) {
        break;
      }
      paragraphLines.push(current);
      i += 1;
    }
    if (paragraphLines.length > 0) {
      blocks.push({ type: 'paragraph', lines: paragraphLines });
    }
  }

  return blocks;
}

function renderInline(text: string, allowBold = true) {
  return parseInline(text).map((node, index) => {
    if (node.type === 'code') {
      return (
        <code
          key={index}
          className="rounded px-1 py-0.5 font-mono text-[0.88em] text-[var(--sf-text-strong)]"
          style={{ backgroundColor: 'var(--sf-bg-code)' }}
        >
          {node.value}
        </code>
      );
    }
    if (node.type === 'bold') {
      return (
        <strong key={index} className="font-semibold text-[var(--sf-text-strong)]">
          {allowBold ? renderInline(node.value, false) : node.value}
        </strong>
      );
    }
    if (node.type === 'math') {
      return <MathSpan key={index} source={node.value} display={node.display} />;
    }
    if (node.type === 'sqrt') {
      return <MathSpan key={index} source={`\\sqrt{${node.value}}`} foldSlash={false} />;
    }
    if (node.type === 'sup') {
      return (
        <sup key={index} className="sf-math-sup">
          {node.value.replace(/-/g, '−')}
        </sup>
      );
    }
    return <Fragment key={index}>{node.value}</Fragment>;
  });
}

export interface AnswerMarkdownProps {
  text: string;
  streaming?: boolean;
  /** Omit a leading `≈` reconstructed-question block when the parent renders it in the quote slot. */
  hideReconstructed?: boolean;
}

export function AnswerMarkdown({
  text,
  streaming = false,
  hideReconstructed = false,
}: AnswerMarkdownProps) {
  const blocks = parseMarkdownBlocks(text);
  const visibleBlocks = hideReconstructed
    ? blocks.filter((block) => block.type !== 'reconstructed')
    : blocks;

  if (visibleBlocks.length === 0) return null;

  return (
    <div className="space-y-2.5 leading-[1.6] tracking-[-0.006em] text-[var(--sf-text)] break-words">
      {visibleBlocks.map((block, index) => {
        const isLast = index === visibleBlocks.length - 1;
        const cursor =
          streaming && isLast ? (
            <span
              aria-hidden="true"
              className="sf-pulse ml-1 inline-block h-[1em] w-[2px] translate-y-[2px] rounded-full align-baseline"
              style={{ backgroundColor: 'var(--sf-accent)' }}
            />
          ) : null;

        switch (block.type) {
          case 'reconstructed':
            return (
              <p
                key={index}
                data-sf-reconstructed="true"
                style={{ borderColor: 'var(--sf-border-subtle)' }}
                className="border-l-2 pl-2.5 text-[12px] leading-snug text-[var(--sf-text-muted)]"
              >
                <span aria-hidden="true" className="mr-1 text-[var(--sf-text-faint)]">
                  ≈
                </span>
                {renderInline(block.text)}
                {cursor}
              </p>
            );

          case 'lead':
            return (
              <p
                key={index}
                data-sf-lead="true"
                className="font-semibold text-[1.05em] leading-[1.48] tracking-[-0.012em] text-[var(--sf-text-strong)]"
              >
                {renderInline(block.text)}
                {cursor}
              </p>
            );

          case 'paragraph':
            return (
              <p key={index} className="text-[var(--sf-text)]">
                {block.lines.map((line, lineIdx) => (
                  <Fragment key={lineIdx}>
                    {lineIdx > 0 && <br />}
                    {renderInline(line)}
                  </Fragment>
                ))}
                {cursor}
              </p>
            );

          case 'ul':
            return (
              <ul key={index} className="list-disc space-y-1 pl-5">
                {block.items.map((item, itemIdx) => (
                  <li
                    key={itemIdx}
                    data-sf-lead={block.emphasizeFirst && itemIdx === 0 ? 'true' : undefined}
                    className={
                      block.emphasizeFirst && itemIdx === 0
                        ? 'font-semibold text-[var(--sf-text-strong)]'
                        : 'text-[var(--sf-text)]'
                    }
                  >
                    {renderInline(item)}
                    {itemIdx === block.items.length - 1 ? cursor : null}
                  </li>
                ))}
              </ul>
            );

          case 'ol':
            return (
              <ol key={index} className="list-decimal space-y-1 pl-5">
                {block.items.map((item, itemIdx) => (
                  <li
                    key={itemIdx}
                    data-sf-lead={block.emphasizeFirst && itemIdx === 0 ? 'true' : undefined}
                    className={
                      block.emphasizeFirst && itemIdx === 0
                        ? 'font-semibold text-[var(--sf-text-strong)]'
                        : 'text-[var(--sf-text)]'
                    }
                  >
                    {renderInline(item)}
                    {itemIdx === block.items.length - 1 ? cursor : null}
                  </li>
                ))}
              </ol>
            );

          case 'math-block':
            return (
              <div key={index} className="sf-scroll overflow-x-auto py-0.5 text-center">
                <MathSpan source={block.content} display />
                {cursor}
              </div>
            );

          case 'code':
            return (
              <div
                key={index}
                className="overflow-hidden rounded-lg border"
                style={{
                  backgroundColor: 'var(--sf-bg-code-block)',
                  borderColor: 'var(--sf-border-subtle)',
                }}
              >
                {block.language && (
                  <div
                    className="border-b px-2.5 py-1 font-mono text-[10px] uppercase tracking-wider text-[var(--sf-text-faint)]"
                    style={{ borderColor: 'var(--sf-border-subtle)' }}
                  >
                    {block.language}
                  </div>
                )}
                <pre className="sf-scroll overflow-x-auto px-3 py-2 font-mono text-[0.86em] leading-[1.45] text-[var(--sf-text-strong)]">
                  <code>
                    {block.content}
                    {cursor}
                  </code>
                </pre>
              </div>
            );
        }
      })}
    </div>
  );
}
