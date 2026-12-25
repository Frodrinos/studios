export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'bold'; value: string }
  | { type: 'code'; value: string }
  | { type: 'math'; value: string; display?: boolean; plain?: boolean }
  | { type: 'sqrt'; value: string }
  | { type: 'sup'; value: string };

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

export function findClosingInlineDollar(text: string, startAfterOpen: number): number {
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

/** `**` between operands (`x**2 + y**2`) or around spaces is code, not bold. */
function isPowerOperator(text: string, open: number, close: number): boolean {
  return /[\p{L}\p{N}_)\]]/u.test(text[open - 1] ?? '') || /[\p{L}\p{N}_(]/u.test(text[close + 2] ?? '') ||
    /\s/.test(text[open + 2]! + text[close - 1]!);
}

function pushText(nodes: InlineNode[], value: string): void {
  if (!value) return;
  const last = nodes[nodes.length - 1];
  if (last?.type === 'text') last.value += value;
  else nodes.push({ type: 'text', value });
}

export interface InlineOptions {
  /** Leave alone what can be code outside backticks: `x**2 + y**2`, `__init__`, `$a+$b`. */
  strict?: boolean;
  /** Find formulas written without LaTeX (default true). */
  plainMath?: boolean;
}

/**
 * Parses inline bold, code, LaTeX math (`$…$`, `$$…$$`, `\(…\)`, `\[…\]`), and plain-text math
 * (formula lines, `(a+b)/2`, `x^2`, `sqrt(x)`) safely without crashing on unclosed streaming markers.
 */
export function parseInline(text: string, options: InlineOptions = {}): InlineNode[] {
  if (options.plainMath === false) return parseSpans(text, options);
  if (isPlainFormula(text)) return [{ type: 'math', value: text.trim(), plain: true }];
  const label = FORMULA_LABEL_RE.exec(text);
  if (label && isPlainFormula(label[2]!)) {
    return [...parseSpans(label[1]!, options), { type: 'math', value: label[2]!.trim(), plain: true }];
  }
  return parseSpans(text, options);
}

function parseSpans(text: string, { strict = false, plainMath = true }: InlineOptions): InlineNode[] {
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
        if (end > i + 1 && !(strict && /[A-Za-z_]/.test(text[end + 1] ?? ''))) {
          nodes.push({ type: 'math', value: text.slice(i + 1, end) });
          i = end + 1;
          continue;
        }
      }
    }

    // 4. Bold (**...** or __...__)
    if ((ch === '*' && text[i + 1] === '*') || (ch === '_' && text[i + 1] === '_' && !strict)) {
      const marker = ch + ch;
      const end = text.indexOf(marker, i + 2);
      if (end > i + 2 && !text.slice(i + 2, end).includes('\n') && !(strict && isPowerOperator(text, i, end))) {
        nodes.push({ type: 'bold', value: text.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    if (!plainMath) {
      pushText(nodes, ch);
      i += 1;
      continue;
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
