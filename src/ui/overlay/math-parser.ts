export type MathNode =
  | { type: 'text'; value: string }
  | { type: 'op'; value: string }
  | { type: 'fn'; value: string }
  | { type: 'paren'; open: string; close: string; children: MathNode[] }
  | { type: 'frac'; num: MathNode[]; den: MathNode[] }
  | { type: 'sqrt'; index?: MathNode[]; body: MathNode[] }
  | { type: 'script'; base: MathNode[]; sup?: MathNode[]; sub?: MathNode[] }
  | { type: 'overline'; body: MathNode[] }
  | { type: 'bold'; body: MathNode[] }
  | { type: 'group'; children: MathNode[] };

const SYMBOLS: Readonly<Record<string, string>> = {
  // Operators & relations
  cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓',
  le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', equiv: '≡', sim: '∼', propto: '∝', infty: '∞',
  to: '→', rightarrow: '→', leftarrow: '←', leftrightarrow: '↔',
  Rightarrow: '⇒', implies: '⇒', Leftarrow: '⇐', Leftrightarrow: '⇔', iff: '⇔', mapsto: '↦',
  in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆', supset: '⊃', supseteq: '⊇',
  cup: '∪', cap: '∩', emptyset: '∅', varnothing: '∅',
  forall: '∀', exists: '∃', neg: '¬', land: '∧', lor: '∨',
  partial: '∂', nabla: '∇', sum: '∑', prod: '∏', int: '∫', iint: '∬', oint: '∮',
  degree: '°', circ: '∘', angle: '∠', perp: '⊥', parallel: '∥',
  dots: '…', ldots: '…', cdots: '⋯', vdots: '⋮', ddots: '⋱',
  // Lowercase Greek
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', varepsilon: 'ε',
  zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ', iota: 'ι', kappa: 'κ',
  lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ', omicron: 'ο', pi: 'π', varpi: 'ϖ',
  rho: 'ρ', varrho: 'ϱ', sigma: 'σ', varsigma: 'ς', tau: 'τ', upsilon: 'υ',
  phi: 'φ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  // Uppercase Greek
  Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ',
  Pi: 'Π', Sigma: 'Σ', Upsilon: 'Υ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
};

const SPACED_OPS = new Set([
  '=', '+', '−', '±', '∓', '×', '÷', '·', '≤', '≥', '≠', '≈', '≡', '∼', '∝', '<', '>',
  '→', '←', '↔', '⇒', '⇐', '⇔', '↦', '∈', '∉', '⊂', '⊆', '⊃', '⊇', '∪', '∩', '∧', '∨',
]);

const FUNCTIONS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'exp', 'lim', 'max', 'min',
  'sup', 'inf', 'det', 'dim', 'ker', 'gcd', 'lcm', 'mod', 'arg', 'deg',
]);

const TEXT_COMMANDS = new Set(['text', 'textrm', 'textup', 'mbox']);
const WRAPPER_COMMANDS = new Set(['mathrm', 'operatorname', 'mathit', 'textit', 'emph', 'mathcal', 'mathsf', 'mathtt', 'boxed']);
const BOLD_COMMANDS = new Set(['mathbf', 'textbf', 'boldsymbol', 'bm']);
const IGNORED_COMMANDS = new Set([
  'displaystyle', 'textstyle', 'scriptstyle', 'scriptscriptstyle', 'limits', 'nolimits',
  'big', 'Big', 'bigg', 'Bigg', 'bigl', 'bigr', 'Bigl', 'Bigr', 'biggl', 'biggr', 'Biggl', 'Biggr',
]);
const SPACE_COMMANDS: Readonly<Record<string, string>> = {
  ',': '\u2009', ';': '\u2005', ':': '\u2005', ' ': ' ', '!': '', quad: '\u2003', qquad: '\u2003\u2003',
};
const DELIM_COMMANDS: Readonly<Record<string, string>> = {
  langle: '⟨', rangle: '⟩', lvert: '|', rvert: '|', vert: '|',
  lVert: '‖', rVert: '‖', Vert: '‖', lfloor: '⌊', rfloor: '⌋', lceil: '⌈', rceil: '⌉',
};
const BLACKBOARD: Readonly<Record<string, string>> = { N: 'ℕ', Z: 'ℤ', Q: 'ℚ', R: 'ℝ', C: 'ℂ', P: 'ℙ', E: '𝔼' };
const ACCENTS: Readonly<Record<string, string>> = {
  hat: '\u0302', widehat: '\u0302', vec: '\u20D7', tilde: '\u0303', widetilde: '\u0303', dot: '\u0307', ddot: '\u0308',
};
const CLOSE_DELIM: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}', '|': '|' };

type RawMathNode = MathNode | { type: 'slash' };

const RADICALS: Readonly<Record<string, string | undefined>> = { '√': undefined, '∛': '3', '∜': '4' };

/** A word space kept from plain-text formulas ("2 кВт"); it also bounds a/b folding. */
const WORD_SPACE: MathNode = { type: 'text', value: ' ' };

class MathParser {
  private readonly src: string;
  private readonly foldSlash: boolean;
  private readonly keepSpaces: boolean;
  private pos = 0;
  /** The character that ended the last `parse`, or empty at the end of the source. */
  private closedBy = '';

  constructor(src: string, foldSlash: boolean, keepSpaces: boolean) {
    this.src = src;
    this.foldSlash = foldSlash;
    this.keepSpaces = keepSpaces;
  }

  /** Parses up to one of `stopChars` or, with `stopRight`, up to `\right`. */
  parse(stopChars = '', stopRight = false): MathNode[] {
    let closedBy = '';
    const nodes: RawMathNode[] = [];
    while (this.pos < this.src.length) {
      const spaced = this.skipSpaces();
      if (this.pos >= this.src.length) break;
      const ch = this.src[this.pos]!;
      if (spaced && this.keepSpaces && this.isWordGap(nodes, ch)) nodes.push(WORD_SPACE);
      if (stopChars.includes(ch)) {
        this.pos += 1;
        closedBy = ch;
        break;
      }
      if (stopRight && this.peekRightCommand()) break;
      if (ch === '^' || ch === '_') {
        this.consumeScript(nodes);
        continue;
      }
      if (ch === '/') {
        this.pos += 1;
        nodes.push(this.foldSlash ? { type: 'slash' } : { type: 'text', value: '/' });
        continue;
      }
      const atom = this.parseAtom(nodes);
      if (atom) nodes.push(atom);
    }
    this.closedBy = closedBy;
    return this.foldSlash ? foldSlashes(nodes) : (nodes as MathNode[]);
  }

  /** Skips whitespace and reports whether any was skipped. */
  private skipSpaces(): boolean {
    const start = this.pos;
    while (this.pos < this.src.length && /\s/.test(this.src[this.pos]!)) this.pos += 1;
    return this.pos > start;
  }

  /** In plain-text formulas a space between two operands separates words or a number from its unit. */
  private isWordGap(nodes: RawMathNode[], next: string): boolean {
    const prev = nodes[nodes.length - 1];
    if (!prev || prev.type === 'slash' || prev.type === 'op' || prev === WORD_SPACE) return false;
    if (prev.type === 'text' && /^[,;:]/.test(prev.value)) return false;
    return !SPACED_OPS.has(next) && !'/^_)]}*·-−+'.includes(next);
  }

  private peekRightCommand(): boolean {
    return this.src.startsWith('\\right', this.pos) && !/[A-Za-z]/.test(this.src[this.pos + 6] ?? '');
  }

  private readDelimiterToken(): string {
    this.skipSpaces();
    if (this.pos >= this.src.length) return '';
    const ch = this.src[this.pos]!;
    if (ch === '\\') {
      this.pos += 1;
      const next = this.src[this.pos];
      if (!next) return '';
      if (!/[A-Za-z]/.test(next)) {
        this.pos += 1;
        return next;
      }
      const start = this.pos;
      while (this.pos < this.src.length && /[A-Za-z]/.test(this.src[this.pos]!)) this.pos += 1;
      const cmd = this.src.slice(start, this.pos);
      return DELIM_COMMANDS[cmd] ?? SYMBOLS[cmd] ?? cmd;
    }
    this.pos += 1;
    return ch === '.' ? '' : ch;
  }

  private parseGroup(singleDigit = false): MathNode[] {
    this.skipSpaces();
    if (this.pos >= this.src.length) return [];
    if (this.src[this.pos] === '{') {
      this.pos += 1;
      return this.parse('}');
    }
    if (singleDigit && /[0-9]/.test(this.src[this.pos]!)) {
      const digit = this.src[this.pos]!;
      this.pos += 1;
      return [{ type: 'text', value: digit }];
    }
    const atom = this.parseAtom([]);
    return atom ? [atom] : [];
  }

  /** Reads `\text{...}` preserving inner spaces while stripping nested braces. */
  private parseTextGroup(): MathNode[] {
    this.skipSpaces();
    if (this.pos >= this.src.length) return [];
    if (this.src[this.pos] !== '{') return this.parseGroup();
    this.pos += 1;
    let depth = 1;
    let out = '';
    while (this.pos < this.src.length && depth > 0) {
      const ch = this.src[this.pos]!;
      this.pos += 1;
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) break;
      } else if (ch === '\\' && this.pos < this.src.length) {
        out += this.src[this.pos]!;
        this.pos += 1;
      } else {
        out += ch;
      }
    }
    return out ? [{ type: 'text', value: out }] : [];
  }

  private parseScriptArg(): MathNode[] {
    this.skipSpaces();
    if (this.pos >= this.src.length) return [];
    if (this.src[this.pos] === '{') {
      this.pos += 1;
      return this.parse('}');
    }
    if (this.src[this.pos] === '(') {
      // Plain-text powers like e^(x+1): the brackets only group the exponent.
      this.pos += 1;
      return this.parse(')');
    }
    if ('-−'.includes(this.src[this.pos]!) && /[A-Za-z0-9]/.test(this.src[this.pos + 1] ?? '')) {
      this.pos += 1;
      const rest = this.parseAtom([]);
      return rest ? [{ type: 'text', value: '−' }, rest] : [{ type: 'text', value: '−' }];
    }
    const atom = this.parseAtom([]);
    return atom ? [atom] : [];
  }

  private consumeScript(nodes: RawMathNode[]): void {
    const kind = this.src[this.pos] === '^' ? 'sup' : 'sub';
    this.pos += 1;
    const arg = this.parseScriptArg();
    // A script with no argument yet (still streaming, or malformed) shows nothing rather than a stray ^ or _.
    if (arg.length === 0) return;
    const prev = nodes[nodes.length - 1];
    if (prev && prev.type === 'script' && !prev[kind]) {
      prev[kind] = arg;
      return;
    }
    if (prev && prev.type !== 'slash' && prev.type !== 'op') {
      nodes.pop();
      nodes.push({ type: 'script', base: [prev], [kind]: arg });
      return;
    }
    nodes.push({ type: 'script', base: [], [kind]: arg });
  }

  private isUnaryPosition(nodes: RawMathNode[]): boolean {
    if (nodes.length === 0) return true;
    const prev = nodes[nodes.length - 1]!;
    if (prev.type === 'slash' || prev.type === 'op') return true;
    return prev.type === 'text' && /^[,;:]$/.test(prev.value.trim());
  }

  private parseAtom(nodes: RawMathNode[]): MathNode | null {
    this.skipSpaces();
    if (this.pos >= this.src.length) return null;
    const ch = this.src[this.pos]!;

    if (ch === '{') {
      this.pos += 1;
      return { type: 'group', children: this.parse('}') };
    }
    if (ch === '(' || ch === '[') {
      this.pos += 1;
      // A half-open interval closes with the other bracket: (−1, 2].
      const children = this.parse(')]');
      return { type: 'paren', open: ch, close: this.closedBy || CLOSE_DELIM[ch]!, children };
    }
    if (ch === '\\') return this.parseCommand();
    if (ch === '-' || ch === '−' || ch === '+') {
      this.pos += 1;
      const sym = ch === '+' ? '+' : '−';
      return this.isUnaryPosition(nodes) ? { type: 'text', value: sym } : { type: 'op', value: sym };
    }
    if (ch === '*' || ch === '·') {
      this.pos += 1;
      return { type: 'op', value: '·' };
    }
    if (SPACED_OPS.has(ch)) {
      this.pos += 1;
      return { type: 'op', value: ch };
    }
    if (this.src.startsWith('sqrt(', this.pos) && !/[A-Za-z]/.test(this.src[this.pos - 1] ?? '')) {
      this.pos += 5;
      return { type: 'sqrt', body: this.parse(')') };
    }
    if (ch in RADICALS) {
      // Unicode radicals written as √x, √(x+1) or ∛8 get the same drawn root as \sqrt.
      this.pos += 1;
      this.skipSpaces();
      if (this.pos >= this.src.length) return { type: 'text', value: ch };
      const index = RADICALS[ch];
      let body: MathNode[];
      if (this.src[this.pos] === '(') {
        this.pos += 1;
        body = this.parse(')');
      } else {
        const atom = this.parseAtom([]);
        body = atom ? [atom] : [];
      }
      return index ? { type: 'sqrt', index: [{ type: 'text', value: index }], body } : { type: 'sqrt', body };
    }
    if (/[0-9]/.test(ch)) {
      const start = this.pos;
      while (this.pos < this.src.length && /[0-9.]/.test(this.src[this.pos]!)) {
        if (this.src[this.pos] === '.' && !/[0-9]/.test(this.src[this.pos + 1] ?? '')) break;
        this.pos += 1;
      }
      return { type: 'text', value: this.src.slice(start, this.pos) };
    }
    this.pos += 1;
    if ((ch === ',' || ch === ';') && /\s/.test(this.src[this.pos] ?? '')) {
      return { type: 'text', value: `${ch}\u2009` };
    }
    return { type: 'text', value: ch };
  }

  private parseCommand(): MathNode | null {
    this.pos += 1;
    if (this.pos >= this.src.length) return null;
    const first = this.src[this.pos]!;
    if (!/[A-Za-z]/.test(first)) {
      this.pos += 1;
      if (first === '\\') return { type: 'text', value: ' ' };
      if (first in SPACE_COMMANDS) return SPACE_COMMANDS[first] ? { type: 'text', value: SPACE_COMMANDS[first]! } : null;
      return { type: 'text', value: first };
    }

    const start = this.pos;
    while (this.pos < this.src.length && /[A-Za-z]/.test(this.src[this.pos]!)) this.pos += 1;
    const name = this.src.slice(start, this.pos);

    if (IGNORED_COMMANDS.has(name)) return null;
    if (name in SPACE_COMMANDS) return SPACE_COMMANDS[name] ? { type: 'text', value: SPACE_COMMANDS[name]! } : null;

    if (name === 'left') {
      const open = this.readDelimiterToken();
      const children = this.parse(undefined, true);
      let close = '';
      if (this.peekRightCommand()) {
        this.pos += 6;
        close = this.readDelimiterToken();
      }
      return !open && !close ? { type: 'group', children } : { type: 'paren', open, close, children };
    }
    if (name === 'right') {
      const delim = this.readDelimiterToken();
      return delim ? { type: 'text', value: delim } : null;
    }
    if (name === 'frac' || name === 'dfrac' || name === 'tfrac' || name === 'cfrac') {
      return { type: 'frac', num: this.parseGroup(true), den: this.parseGroup(true) };
    }
    if (name === 'sqrt') {
      this.skipSpaces();
      let index: MathNode[] | undefined;
      if (this.src[this.pos] === '[') {
        this.pos += 1;
        index = this.parse(']');
      }
      const body = this.parseGroup(true);
      return index ? { type: 'sqrt', index, body } : { type: 'sqrt', body };
    }
    if (name === 'overline' || name === 'bar') return { type: 'overline', body: this.parseGroup() };
    if (name in ACCENTS) {
      const body = this.parseGroup();
      if (body.length === 1 && body[0]?.type === 'text' && body[0].value.length === 1) {
        return { type: 'text', value: `${body[0].value}${ACCENTS[name]!}` };
      }
      return { type: 'group', children: body };
    }
    if (name === 'mathbb') {
      const body = this.parseGroup().map((node) =>
        node.type === 'text'
          ? { type: 'text' as const, value: [...node.value].map((c) => BLACKBOARD[c] ?? c).join('') }
          : node,
      );
      return { type: 'group', children: body };
    }
    if (TEXT_COMMANDS.has(name)) return { type: 'group', children: this.parseTextGroup() };
    if (BOLD_COMMANDS.has(name)) return { type: 'bold', body: name === 'textbf' ? this.parseTextGroup() : this.parseGroup() };
    if (WRAPPER_COMMANDS.has(name)) return { type: 'group', children: this.parseGroup() };
    if (FUNCTIONS.has(name)) return { type: 'fn', value: name };
    if (name in SYMBOLS) {
      const sym = SYMBOLS[name]!;
      return SPACED_OPS.has(sym) ? { type: 'op', value: sym } : { type: 'text', value: sym };
    }

    // Unknown command: readable name without backslash; render following {arg} cleanly too.
    this.skipSpaces();
    if (this.src[this.pos] === '{') {
      return { type: 'group', children: [{ type: 'text', value: `${name} ` }, ...this.parseGroup()] };
    }
    return { type: 'text', value: name };
  }
}

function isSlashBarrier(node: RawMathNode): boolean {
  if (node.type === 'slash' || node.type === 'op' || node === WORD_SPACE) return true;
  return node.type === 'text' && /^[,;:]$/.test(node.value.trim());
}

function unwrapParens(nodes: MathNode[]): MathNode[] {
  if (nodes.length === 1 && nodes[0]?.type === 'paren' && nodes[0].open === '(' && nodes[0].close === ')') {
    return nodes[0].children;
  }
  return nodes;
}

function foldSlashes(raw: RawMathNode[]): MathNode[] {
  const out: MathNode[] = [];
  let i = 0;
  while (i < raw.length) {
    const current = raw[i]!;
    if (current.type !== 'slash') {
      out.push(current);
      i += 1;
      continue;
    }
    let numStart = out.length;
    while (numStart > 0 && !isSlashBarrier(out[numStart - 1]!)) numStart -= 1;
    let denEnd = i + 1;
    while (denEnd < raw.length && !isSlashBarrier(raw[denEnd]!)) denEnd += 1;

    if (numStart === out.length || denEnd === i + 1) {
      out.push({ type: 'text', value: '/' });
      i += 1;
      continue;
    }
    out.push({
      type: 'frac',
      num: unwrapParens(out.splice(numStart)),
      den: unwrapParens(raw.slice(i + 1, denEnd) as MathNode[]),
    });
    i = denEnd;
  }
  return out;
}

export interface MathOptions {
  /** Fold `a/b` into stacked fractions (default true). */
  foldSlash?: boolean;
  /** Keep word spaces of a plain-text formula, e.g. between a number and its unit (default false). */
  plain?: boolean;
}

/** Parses a LaTeX / inline math expression into a lightweight AST (no external dependencies). */
export function parseMath(source: string, options?: MathOptions): MathNode[] {
  return new MathParser(source.trim(), options?.foldSlash !== false, options?.plain === true).parse();
}
