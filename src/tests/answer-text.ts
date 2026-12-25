/** Splits the text of a Tests answer into lines and code blocks, and turns it into the plain text that Copy writes. */
import { parseInline } from '@/src/ui/overlay/inline';
import { parseMath } from '@/src/ui/overlay/math-parser';
import { mathToText } from '@/src/ui/overlay/math-text';

export type AnswerPart = { type: 'line' | 'code'; value: string };

/** A fenced code block. The closing fence is missing when the reply was cut off. */
const CODE_BLOCK = /^[ \t]*```[^\n`]*\n([\s\S]*?)(?:\n[ \t]*```[ \t]*$|(?![\s\S]))/gm;
const DISPLAY_MATH = /\$\$[^$]+\$\$|\\\[[\s\S]+?\\\]/g;

function lines(text: string): AnswerPart[] {
  return text
    .replace(/```([^`\n]+)```/g, '`$1`')
    // A display formula can take several lines.
    .replace(DISPLAY_MATH, (math) => math.replace(/\s*\n\s*/g, ' '))
    .split('\n')
    .map((value) => ({ type: 'line', value }));
}

export function answerParts(text: string): AnswerPart[] {
  const parts: AnswerPart[] = [];
  let last = 0;
  for (const match of text.matchAll(CODE_BLOCK)) {
    if (match.index > last) parts.push(...lines(text.slice(last, match.index - 1)));
    parts.push({ type: 'code', value: match[1]! });
    last = match.index + match[0].length + 1;
  }
  if (last < text.length || !parts.length) parts.push(...lines(text.slice(last)));
  return parts;
}

function plainLine(line: string): string {
  return parseInline(line, { strict: true, plainMath: false })
    .map((node) => {
      if (node.type === 'math') return mathToText(parseMath(node.value));
      return node.type === 'bold' ? plainLine(node.value) : node.value;
    })
    .join('');
}

/** The answer without Markdown and LaTeX marks. Code and formulas written as plain text stay exactly as they are. */
export function plainAnswerText(text: string): string {
  return answerParts(text).map(({ type, value }) => (type === 'code' ? value : plainLine(value))).join('\n');
}
