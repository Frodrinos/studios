/**
 * Draws answer text in the Tests card: bold, code and formulas, the same as the call overlay. The card script goes
 * into any website, so it uses the overlay's parsers without React and builds only safe DOM nodes.
 */
import { parseInline, type InlineNode } from '@/src/ui/overlay/inline';
import { parseMath, type MathNode } from '@/src/ui/overlay/math-parser';
import { mathToText } from '@/src/ui/overlay/math-text';
import { answerParts } from './answer-text';

const SVG = 'http://www.w3.org/2000/svg';

function radical(doc: Document): SVGSVGElement {
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 11 18');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('class', 'sf-math-sqrt-svg');
  const path = doc.createElementNS(SVG, 'path');
  for (const [name, value] of Object.entries({
    d: 'M0.6 10.6 L3.1 9.2 L5.9 17.1 L10.7 0.6', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.35',
    'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'vector-effect': 'non-scaling-stroke',
  })) path.setAttribute(name, value);
  svg.append(path);
  return svg;
}

/** The DOM counterpart of `renderMathNodes` in the overlay's math.tsx: same tree, same classes. */
function mathNodes(nodes: MathNode[], doc: Document): Node[] {
  const box = (tag: 'span' | 'sup' | 'sub' | 'strong', name: string, ...children: Node[]) => {
    const node = doc.createElement(tag);
    if (name) node.className = `sf-math-${name}`;
    node.append(...children);
    return node;
  };
  const draw = (children: MathNode[]) => mathNodes(children, doc);
  const text = (value: string) => doc.createTextNode(value);

  return nodes.flatMap((node): Node[] => {
    switch (node.type) {
      case 'text':
        return [text(node.value)];
      case 'op':
      case 'fn':
        return [box('span', node.type, text(node.value))];
      case 'paren':
        return [box('span', 'paren', text(node.open), ...draw(node.children), text(node.close))];
      case 'group':
        return draw(node.children);
      case 'bold':
        return [box('strong', '', ...draw(node.body))];
      case 'overline':
        return [box('span', 'overline', ...draw(node.body))];
      case 'frac':
        return [box('span', 'frac', box('span', 'num', ...draw(node.num)), box('span', 'den', ...draw(node.den)))];
      case 'sqrt':
        return [box('span', 'sqrt',
          ...(node.index?.length ? [box('sup', 'sqrt-idx', ...draw(node.index))] : []),
          box('span', 'sqrt-wrap', radical(doc), box('span', 'sqrt-body', ...draw(node.body))))];
      case 'script': {
        const scripts = [
          ...(node.sup ? [box('sup', 'sup', ...draw(node.sup))] : []),
          ...(node.sub ? [box('sub', 'sub', ...draw(node.sub))] : []),
        ];
        return [box('span', 'script', ...draw(node.base), ...(scripts.length > 1 ? [box('span', 'scripts-stack', ...scripts)] : scripts))];
      }
    }
  });
}

function formula(nodes: MathNode[], doc: Document, display = false): HTMLElement {
  const math = doc.createElement('span');
  math.className = display ? 'sf-math sf-math-block' : 'sf-math';
  // The drawing alone would be read as "12x" for 1/(2x).
  math.setAttribute('role', 'img');
  math.setAttribute('aria-label', mathToText(nodes));
  math.append(...mathNodes(nodes, doc));
  return math;
}

function inlineNode(node: InlineNode, doc: Document): Node {
  switch (node.type) {
    case 'text':
      return doc.createTextNode(node.value);
    case 'code': {
      const code = doc.createElement('code');
      code.textContent = node.value;
      return code;
    }
    case 'bold': {
      const strong = doc.createElement('strong');
      strong.append(...parseInline(node.value, { strict: true }).map((child) =>
        child.type === 'bold' ? doc.createTextNode(child.value) : inlineNode(child, doc)));
      return strong;
    }
    case 'math':
      return formula(parseMath(node.value, { plain: node.plain }), doc, node.display);
    case 'sqrt':
      return formula(parseMath(`\\sqrt{${node.value}}`, { foldSlash: false }), doc);
    case 'sup': {
      const sup = doc.createElement('sup');
      sup.className = 'sf-math-sup';
      sup.textContent = node.value.replace(/-/g, '−');
      return sup;
    }
  }
}

export function appendAnswerText(parent: HTMLElement, text: string, doc: Document): void {
  answerParts(text).forEach(({ type, value }, index, parts) => {
    if (type === 'code') {
      const code = doc.createElement('code');
      code.className = 'sf-tests-code-block';
      code.textContent = value;
      parent.append(code);
      return;
    }
    if (parts[index - 1]?.type === 'line') parent.append('\n');
    parent.append(...parseInline(value, { strict: true }).map((node) => inlineNode(node, doc)));
  });
  // A formula does not wrap everywhere, so its text can be scrolled sideways.
  if (parent.querySelector('.sf-math')) parent.classList.add('sf-tests-with-math');
}
