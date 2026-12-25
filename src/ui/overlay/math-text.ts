import type { MathNode } from './math-parser';

const SUPERSCRIPT: Readonly<Record<string, string>> = {
  0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '−': '⁻', '∘': '°',
};
const SUBSCRIPT: Readonly<Record<string, string>> = {
  0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', ',': ',',
};
const RADICAL: Readonly<Record<string, string>> = { 2: '√', 3: '∛', 4: '∜' };
const ARITHMETIC = new Set(['+', '−', '±', '∓', '×', '÷', '·']);

/** After such a character a fraction would read as part of the product: `x1/2`. */
const ENDS_IN_FACTOR = /[\p{L}\p{N})\]}!%°′∑∏∫÷/]$/u;
const STARTS_AS_FACTOR = /^[\p{L}\p{N}!%°′∑∏∫]/u;

/** Groups and bold draw no brackets of their own. */
function flatten(nodes: MathNode[]): MathNode[] {
  return nodes.flatMap((node) =>
    node.type === 'group' ? flatten(node.children) : node.type === 'bold' ? flatten(node.body) : [node],
  );
}

function isSpace(node: MathNode): boolean {
  return node.type === 'text' && !node.value.trim();
}

function startsAsFactor(node: MathNode | undefined): boolean {
  if (!node || node.type === 'op') return false;
  return node.type !== 'text' || STARTS_AS_FACTOR.test(node.value);
}

/** One letter, number or word, which needs no brackets under a root or in an index. */
function isAtom(nodes: MathNode[]): boolean {
  return nodes.length === 1 && nodes[0]!.type === 'text' && !/[\s/]/.test(nodes[0]!.value);
}

function operand(source: MathNode[], side: 'numerator' | 'denominator'): string {
  const nodes = flatten(source);
  const text = write(nodes);
  const compound = side === 'denominator'
    ? nodes.length > 1
    : nodes.some((node) => node.type === 'fn' || (node.type === 'op' && !'·×'.includes(node.value)));
  return compound || nodes.some((node) => node.type === 'frac') || /[\s/∑∏∫]/.test(text) ? `(${text})` : text;
}

function script(mark: '^' | '_', source: MathNode[], beforeFactor: boolean): string {
  const nodes = flatten(source);
  const text = write(nodes);
  const map = mark === '^' ? SUPERSCRIPT : SUBSCRIPT;
  if ([...text].every((char) => char in map)) return [...text].map((char) => map[char]).join('');
  return isAtom(nodes) && !beforeFactor ? mark + text : `${mark}(${text})`;
}

function write(source: MathNode[], topLevel = false): string {
  const nodes = flatten(source);
  let out = '';
  nodes.forEach((node, index) => {
    const next = nodes.slice(index + 1).find((other) => !isSpace(other));
    const beforeFactor = startsAsFactor(next);
    const functionGap = next && !['op', 'paren', 'frac'].includes(next.type) ? ' ' : '';
    switch (node.type) {
      case 'text':
        out += node.value;
        break;
      case 'op':
        out += topLevel && !ARITHMETIC.has(node.value) ? ` ${node.value} ` : node.value;
        break;
      case 'fn':
        out += (/[\p{L}\p{N}]$/u.test(out) ? ' ' : '') + node.value + functionGap;
        break;
      case 'paren':
        out += node.open + write(node.children) + node.close;
        break;
      case 'frac': {
        const text = `${operand(node.num, 'numerator')}/${operand(node.den, 'denominator')}`;
        // "2 1/2" is a mixed number.
        if (/\d$/.test(out) && /^\d+\/\d+$/.test(text) && !beforeFactor) out += ` ${text}`;
        else out += beforeFactor || ENDS_IN_FACTOR.test(out) ? `(${text})` : text;
        break;
      }
      case 'sqrt': {
        const body = flatten(node.body);
        const degree = node.index ? write(node.index) : '2';
        if (degree in RADICAL) out += RADICAL[degree] + (isAtom(body) && !beforeFactor ? write(body) : `(${write(body)})`);
        else out += `(${write(body)})^(1/${degree})`;
        break;
      }
      case 'script': {
        const base = flatten(node.base);
        const text = write(base);
        const bare = base.length === 0 || (base.length === 1 && ['text', 'paren', 'fn', 'overline'].includes(base[0]!.type));
        out += bare ? text : `(${text})`;
        if (node.sub) out += script('_', node.sub, beforeFactor && !node.sup);
        if (node.sup) out += script('^', node.sup, beforeFactor);
        if (base[0]?.type === 'fn') out += functionGap;
        break;
      }
      case 'overline':
        out += [...write(node.body)].map((char) => `${char}\u0305`).join('');
        break;
    }
  });
  return out;
}

/**
 * Writes a parsed formula on one line of plain text that keeps its meaning without the drawing:
 * `1/(2√x)`, `x²`, `(a+b)/(c−d)`.
 */
export function mathToText(nodes: MathNode[]): string {
  return write(nodes, true).replace(/\s+/g, ' ').trim();
}
