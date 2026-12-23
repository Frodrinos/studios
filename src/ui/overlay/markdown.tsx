import { Fragment } from 'react';
import { MathSpan } from './math';

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'code'; value: string }
  | { type: 'math'; value: string; display?: boolean; plain?: boolean }
  | { type: 'sqrt'; value: string }
  | { type: 'sup'; value: string };

export type MarkdownBlock =
  | { type: 'reconstructed'; text: string }
  | { type: 'lead'; text: string }
  | { type: 'paragraph'; lines: string[] }
  | { type: 'ul'; items: string[]; emphasizeFirst?: boolean }
  | { type: 'ol'; items: string[]; numbers: number[]; emphasizeFirst?: boolean }
  | { type: 'code'; language: string; content: string; unclosed?: boolean }
  | { type: 'math-block'; content: string; unclosed?: boolean };

const RECONSTRUCTED_RE = /^≈(?:\s+(.*))?$/;
const UL_ITEM_RE = /^\s*[-*•]\s+(.*)$/;
const OL_ITEM_RE = /^\s*(\d+)[.)]\s+(.*)$/;
const HEADING_RE = /^#{1,6}\s+(.*)$/;
const FENCE_OPEN_RE = /^```\s*([^\s`]*)[^`]*$/;
const FENCE_CLOSE_RE = /^```\s*$/;
const PLAIN_BASE_RE = /[A-Za-z0-9)\u0370-\u03FF]/;
const PLAIN_SUP_TOKEN_RE = /^-?[A-Za-z0-9]+/;

// Plain-text formulas ("I = U/R", "x = (5 ± 1)/2", "E = P·t = 2 кВт · 3 ч") written without LaTeX.
const FORMULA_CHARS_RE = /^[A-Za-z0-9\u0370-\u03FF\u0400-\u04FF\s+\-−*/·×÷=<>≤≥≠≈±^().,'′!%°√∛∜∞∑∫∂→⇒⇔²³¹⁰⁴-⁹⁺⁻ⁿ₀-₉½¼¾⅓⅔[\]|]+$/;
const FORMULA_RELATION_RE = /[=<>≤≥≠≈→⇒⇔]/;
const CODE_OPERATOR_RE = /==|!=|<=|>=|=>|->|:=|\+\+|--|[-+*/%]=|\*\*|\/\//;
const CYRILLIC_SLASH_RE = /[\u0400-\u04FF]\/|\/[\u0400-\u04FF]/;
const LETTER_RUN_RE = /[A-Za-z\u0400-\u04FF]+/g;
const MATH_WORDS = new Set([
  'sqrt', 'sin', 'cos', 'tan', 'cot', 'log', 'ln', 'lg', 'exp', 'lim', 'max', 'min', 'mod', 'gcd', 'lcm',
  'arcsin', 'arccos', 'arctan', 'sinh', 'cosh', 'tanh',
]);
// "Ответ: x = 2", "**Мощность:** P = U·I": a label in front of a formula.
const FORMULA_LABEL_RE = /^(.*?:(?:\*\*|__)?\s+)(\S.*)$/;
const PLAIN_FRACTION_GROUP_RE = /^[A-Za-z0-9\u0370-\u03FF\s+\-−*·×÷^.,±√²³ⁿ()]+$/;
const OPERAND_TOKEN_RE = /^[A-Za-z0-9\u0370-\u03FF]+(?:\.[0-9]+)?/;
const ROOT_TOKEN_RE = /^(?:[0-9]+(?:[.,][0-9]+)?|[A-Za-z\u0370-\u03FF])(?![A-Za-z])/;
const PLAIN_POWER_BASE_RE = /(?:[0-9]+(?:\.[0-9]+)?|[A-Za-z\u0370-\u03FF]|\([^()\n]*\))$/;
const OPERAND_BOUNDARY_RE = /[\s=+\-−*·×÷<>≤≥≈±,;(]/;

function hasOnlyMathWords(text: string): boolean {
  for (const [word] of text.matchAll(LETTER_RUN_RE)) {
    if (word.length > 3 && !MATH_WORDS.has(word.toLowerCase())) return false;
  }
  return true;
}

/** True when a whole line is a formula such as `I = U/R` or `x₁ = (5 + 1)/2`, not prose, code or a date. */
export function isPlainFormula(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 200 &&
    FORMULA_CHARS_RE.test(trimmed) &&
    FORMULA_RELATION_RE.test(trimmed) &&
    !CODE_OPERATOR_RE.test(trimmed) &&
    // Units and choices such as км/ч or и/или are not fractions.
    !CYRILLIC_SLASH_RE.test(trimmed) &&
    hasOnlyMathWords(trimmed)
  );
}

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

/** Reads one fraction operand: `(a+b)`, `sqrt(x)`, `2a`, `f(x)`, optionally with a power. */
function readFractionOperand(text: string, start: number): { end: number; grouped: boolean } | null {
  let end: number;
  let grouped = false;
  const openAt = text.startsWith('sqrt(', start) ? start + 4 : text[start] === '(' ? start : -1;
  if (openAt >= 0) {
    const close = findBalancedClose(text, openAt, '(', ')');
    const inner = close > 0 ? text.slice(openAt + 1, close) : '';
    if (!inner.trim() || !PLAIN_FRACTION_GROUP_RE.test(inner) || !hasOnlyMathWords(inner)) return null;
    end = close + 1;
    grouped = true;
  } else {
    const token = OPERAND_TOKEN_RE.exec(text.slice(start));
    if (!token || !hasOnlyMathWords(token[0])) return null;
    end = start + token[0].length;
    if (text[end] === '(') {
      const call = readFractionOperand(text, end);
      if (!call) return null;
      end = call.end;
      grouped = true;
    }
  }
  if (text[end] === '^') {
    const next = text[end + 1];
    if (next === '(' || next === '{') {
      const close = findBalancedClose(text, end + 1, next, next === '(' ? ')' : '}');
      if (close > 0) end = close + 1;
    } else {
      const sup = PLAIN_SUP_TOKEN_RE.exec(text.slice(end + 1));
      if (sup) end += 1 + sup[0].length;
    }
  }
  while (/[²³¹⁰⁴-⁹ⁿ]/.test(text[end] ?? '')) end += 1;
  return { end, grouped };
}

function isInsideUrl(text: string, index: number): boolean {
  const wordStart = text.lastIndexOf(' ', index) + 1;
  const wordEnd = text.indexOf(' ', index);
  const word = text.slice(wordStart, wordEnd < 0 ? text.length : wordEnd);
  return word.includes('://') || word.startsWith('www.');
}

/**
 * Matches a plain-text fraction in prose, such as `(a+b)/(c−d)`, `(a+b)/2` or `1/(1+x)`. One side must be
 * bracketed, so `24/7`, `12/05`, `A/B`, `км/ч` and `и/или` stay text.
 */
function matchPlainFraction(text: string, start: number): number {
  if (start > 0 && !OPERAND_BOUNDARY_RE.test(text[start - 1]!)) return -1;
  const left = readFractionOperand(text, start);
  if (!left || text[left.end] !== '/') return -1;
  const right = readFractionOperand(text, left.end + 1);
  if (!right || !(left.grouped || right.grouped)) return -1;
  if (/[A-Za-z0-9\u0400-\u04FF/]/.test(text[right.end] ?? '')) return -1;
  if (isInsideUrl(text, start)) return -1;
  return right.end;
}

function pushText(nodes: InlineNode[], value: string): void {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last?.type === 'text') last.value += value;
  else nodes.push({ type: 'text', value });
}

/**
 * Parses inline bold, code, LaTeX math (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`), and plain-text math
 * (formula lines, `(a+b)/2`, `x^2`, `sqrt(x)`) safely without crashing on unclosed streaming markers.
 */
export function parseInline(text: string): InlineNode[] {
  if (isPlainFormula(text)) return [{ type: 'math', value: text.trim(), plain: true }];
  const label = FORMULA_LABEL_RE.exec(text);
  if (label && isPlainFormula(label[2]!)) {
    return [...parseSpans(label[1]!), { type: 'math', value: label[2]!.trim(), plain: true }];
  }
  return parseSpans(text);
}

function parseSpans(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  const hasSlash = text.includes('/');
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

    // 5. Plain-text fractions with a bracketed side, such as (a+b)/2.
    if (hasSlash && (ch === '(' || /[A-Za-z0-9\u0370-\u03FF]/.test(ch))) {
      const end = matchPlainFraction(text, i);
      if (end > 0) {
        nodes.push({ type: 'math', value: text.slice(i, end), plain: true });
        i = end;
        continue;
      }
    }

    // 6. Plain-text sqrt(...) outside code and math (not a property access like Math.sqrt(x)).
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

    // Unicode roots in prose: √2, √x, ∛(x+1) get the same drawn root as sqrt(...).
    if (ch === '√' || ch === '∛' || ch === '∜') {
      const close = text[i + 1] === '(' ? findBalancedClose(text, i + 1, '(', ')') : -1;
      const token = close < 0 ? ROOT_TOKEN_RE.exec(text.slice(i + 1))?.[0] : undefined;
      const inner = close > i + 2 ? text.slice(i + 2, close).trim() : token;
      if (inner) {
        nodes.push({ type: 'math', value: `${ch}(${inner})`, plain: true });
        i = close > 0 ? close + 1 : i + 1 + inner.length;
        continue;
      }
    }

    // 7. Plain-text powers like x^2, 2^n, 10^-3, (a+b)^2, e^{x+1}, e^(x+1).
    if (ch === '^' && i > 0 && PLAIN_BASE_RE.test(text[i - 1]!)) {
      const next = text[i + 1];
      let end = -1;
      if (next === '{' || next === '(') {
        const close = findBalancedClose(text, i + 1, next, next === '{' ? '}' : ')');
        if (close > i + 2 && text.slice(i + 2, close).trim()) end = close + 1;
      } else if (next) {
        const match = PLAIN_SUP_TOKEN_RE.exec(text.slice(i + 1));
        if (match) end = i + 1 + match[0].length;
      }
      if (end > 0) {
        // Lay the power out with its base, exactly like LaTeX x^{2}, so line spacing matches.
        const last = nodes[nodes.length - 1];
        const base = last?.type === 'text' ? PLAIN_POWER_BASE_RE.exec(last.value)?.[0] : undefined;
        if (last?.type === 'text' && base) {
          last.value = last.value.slice(0, -base.length);
          if (!last.value) nodes.pop();
          nodes.push({ type: 'math', value: base + text.slice(i, end), plain: true });
        } else {
          const inner = text.slice(i + 1, end);
          nodes.push({ type: 'sup', value: /^[({]/.test(inner) ? inner.slice(1, -1).trim() : inner });
        }
        i = end;
        continue;
      }
    }

    pushText(nodes, ch);
    i += 1;
  }

  return nodes;
}

/** Finds a math opener on a line whose closer has not streamed in yet. */
function findOpenMath(line: string): { at: number; close: string } | null {
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === '`') {
      const end = line.indexOf('`', i + 1);
      if (end < 0) return null;
      i = end + 1;
      continue;
    }
    if (ch === '\\') {
      const next = line[i + 1];
      if (next === '(' || next === '[') {
        const close = next === '(' ? '\\)' : '\\]';
        const end = line.indexOf(close, i + 2);
        if (end < 0) return { at: i, close };
        i = end + 2;
        continue;
      }
      i += 2;
      continue;
    }
    if (ch === '$') {
      if (line[i + 1] === '$') {
        const end = line.indexOf('$$', i + 2);
        if (end < 0) return { at: i, close: '$$' };
        i = end + 2;
        continue;
      }
      const end = findClosingInlineDollar(line, i + 1);
      if (end > 0) {
        i = end + 1;
        continue;
      }
      // An opener only when math clearly starts; "$5" stays a price.
      const rest = line.slice(i + 1);
      if (!rest.includes('$') && /^[^\s\d]|[\\^_{]/.test(rest)) return { at: i, close: '$' };
    }
    i += 1;
  }
  return null;
}

const PLAIN_MATH_OPENER_RE = /(?:sqrt|[√∛∜/^])$/;

/** Closes brackets of a plain-text root, fraction or power that is still streaming, e.g. `sqrt(b^2 − 4`. */
function closeOpenPlainMath(line: string): string {
  // Inside an unfinished `code` span brackets belong to the code.
  if ((line.match(/`/g)?.length ?? 0) % 2 === 1) return line;
  const open: { at: number; math: boolean }[] = [];
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '(') open.push({ at: i, math: PLAIN_MATH_OPENER_RE.test(line.slice(0, i)) });
    else if (line[i] === ')') open.pop();
  }
  const first = open.findIndex((paren) => paren.math);
  if (first < 0) return line;
  const last = open[open.length - 1]!;
  if (!line.slice(last.at + 1).trim()) {
    // Nothing inside yet: hide the dangling opener (`sqrt(`, `/(`) until its content arrives.
    if (open.length - 1 === first) return line.slice(0, last.at).replace(/(?:sqrt|[√∛∜/^])$/, '');
    return line.slice(0, last.at) + ')'.repeat(open.length - 1 - first);
  }
  return line + ')'.repeat(open.length - first);
}

/**
 * Makes the still-streaming last line render cleanly: closes an open `$…$`, `$$…$$`, `\(…\)` or `\[…\]`
 * and open plain-text roots or fractions, and drops a dangling `\` or `^`. Final answers render as written.
 */
export function closeStreamingTail(raw: string): string {
  const lineStart = raw.lastIndexOf('\n') + 1;
  const fences = raw.slice(0, lineStart).split('\n').filter((line) => line.trim().startsWith('```')).length;
  if (fences % 2 === 1) return raw;
  let line = raw.slice(lineStart);
  if (line.trim().startsWith('```')) return raw;
  line = line
    .replace(/(^|[^\\])\\$/, '$1')
    .replace(/(?<=[A-Za-z0-9)}\]²³])[\^_]$/, '')
    .replace(/(?<![A-Za-z.\\])sqrt$/, '');
  const pending = findOpenMath(line);
  if (pending) {
    const rest = line.slice(pending.at + pending.close.length);
    if (!rest.trim()) {
      line = line.slice(0, pending.at);
    } else {
      line = line.trimEnd();
      line += pending.close === '$$' && line.endsWith('$') ? '$' : pending.close;
    }
  } else {
    line = closeOpenPlainMath(line);
  }
  return raw.slice(0, lineStart) + line;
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
      // Keep the written numbers: a list can go on after a gap or name quiz questions. "1. 1. 1." still counts up.
      const numbers: number[] = [];
      const emphasizeFirst = !hasLead;
      hasLead = true;
      while (i < lines.length) {
        const m = OL_ITEM_RE.exec(lines[i] ?? '');
        if (!m) break;
        items.push((m[2] ?? '').trim());
        numbers.push(Math.max(Number(m[1]), (numbers.at(-1) ?? -1) + 1));
        i += 1;
      }
      blocks.push({ type: 'ol', items, numbers, emphasizeFirst });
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
      return <MathSpan key={index} source={node.value} display={node.display} plain={node.plain} />;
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
  const blocks = parseMarkdownBlocks(streaming ? closeStreamingTail(text) : text);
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
                    value={block.numbers[itemIdx]}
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
