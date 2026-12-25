import { Fragment, type ReactNode } from 'react';
import { parseMath, type MathNode } from './math-parser';

function renderMathNodes(nodes: MathNode[]): ReactNode {
  return nodes.map((node, index) => {
    switch (node.type) {
      case 'text':
        return <Fragment key={index}>{node.value}</Fragment>;
      case 'op':
        return <span key={index} className="sf-math-op">{node.value}</span>;
      case 'fn':
        return <span key={index} className="sf-math-fn">{node.value}</span>;
      case 'paren':
        return (
          <span key={index} className="sf-math-paren">
            {node.open}{renderMathNodes(node.children)}{node.close}
          </span>
        );
      case 'group':
        return <Fragment key={index}>{renderMathNodes(node.children)}</Fragment>;
      case 'bold':
        return (
          <strong key={index} className="font-semibold text-[var(--sf-text-strong)]">
            {renderMathNodes(node.body)}
          </strong>
        );
      case 'overline':
        return <span key={index} className="sf-math-overline">{renderMathNodes(node.body)}</span>;
      case 'frac':
        return (
          <span key={index} data-sf-math-frac="true" className="sf-math-frac">
            <span className="sf-math-num">{renderMathNodes(node.num)}</span>
            <span className="sf-math-den">{renderMathNodes(node.den)}</span>
          </span>
        );
      case 'sqrt':
        return (
          <span key={index} data-sf-math-sqrt="true" className="sf-math-sqrt">
            {node.index && node.index.length > 0 && (
              <sup data-sf-math-sqrt-idx="true" className="sf-math-sqrt-idx">
                {renderMathNodes(node.index)}
              </sup>
            )}
            <span className="sf-math-sqrt-wrap">
              <svg aria-hidden="true" viewBox="0 0 11 18" preserveAspectRatio="none" className="sf-math-sqrt-svg">
                <path
                  d="M0.6 10.6 L3.1 9.2 L5.9 17.1 L10.7 0.6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
              </svg>
              <span className="sf-math-sqrt-body">{renderMathNodes(node.body)}</span>
            </span>
          </span>
        );
      case 'script':
        return (
          <span key={index} className="sf-math-script">
            {renderMathNodes(node.base)}
            {node.sub && node.sup ? (
              <span className="sf-math-scripts-stack">
                <sup className="sf-math-sup">{renderMathNodes(node.sup)}</sup>
                <sub className="sf-math-sub">{renderMathNodes(node.sub)}</sub>
              </span>
            ) : (
              <>
                {node.sup && <sup className="sf-math-sup">{renderMathNodes(node.sup)}</sup>}
                {node.sub && <sub className="sf-math-sub">{renderMathNodes(node.sub)}</sub>}
              </>
            )}
          </span>
        );
    }
  });
}

export function MathSpan({
  source,
  display = false,
  foldSlash = true,
  plain = false,
}: {
  source: string;
  display?: boolean;
  foldSlash?: boolean;
  plain?: boolean;
}) {
  const nodes = parseMath(source, { foldSlash, plain });
  if (display) {
    return (
      <div data-sf-math="block" className="sf-math sf-math-block">
        {renderMathNodes(nodes)}
      </div>
    );
  }
  return (
    <span data-sf-math="inline" className="sf-math">
      {renderMathNodes(nodes)}
    </span>
  );
}
