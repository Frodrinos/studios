/** Sentence punctuation with any closing quotes or brackets after it. */
const SENTENCE_END = String.raw`[.!?]+["'”’»\])]*`;

/** A word that ends a sentence. */
export const SENTENCE_END_WORD = new RegExp(`${SENTENCE_END}$`);

// Whitespace or the end must follow the punctuation, so decimals and domains stay in one sentence.
const SENTENCE_BOUNDARY = new RegExp(String.raw`${SENTENCE_END}(?=\s|$)`, 'g');

export interface CaptionSentence {
  text: string;
  /** Ends with sentence punctuation. */
  punctuated: boolean;
  /** A question, or a sentence that more speech already follows. */
  complete: boolean;
}

/** Splits a caption into sentences; the last one may still be growing. */
export function splitCaption(text: string): CaptionSentence[] {
  const sentences: CaptionSentence[] = [];
  const clean = text.trim();
  let start = 0;
  for (const match of clean.matchAll(SENTENCE_BOUNDARY)) {
    const end = match.index + match[0].length;
    sentences.push({
      text: clean.slice(start, end).trim(),
      punctuated: true,
      complete: match[0].includes('?') || end < clean.length,
    });
    start = end;
  }
  if (start < clean.length) sentences.push({ text: clean.slice(start).trim(), punctuated: false, complete: false });
  return sentences;
}

/** Compares sentences regardless of case, spacing and the final punctuation, which Meet often rewrites. */
export function sentenceKey(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[.!?\s"'”’»\])]+$/, '').trim().replace(/\s+/g, ' ');
}

/** One unpunctuated draft grew into the other by whole words. */
export function isDraftRevision(a: string, b: string): boolean {
  return a.startsWith(`${b} `) || b.startsWith(`${a} `);
}
