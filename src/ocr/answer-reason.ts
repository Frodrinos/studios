/**
 * Finds the reason a model wrote on the answer line itself ("False. The first machines were started by hand").
 * A real answer must never be cut, so only clear cases are split and everything else stays whole.
 */
export interface SplitAnswer {
  answer: string;
  reason: string;
}

/** Words that open a reason and never an answer. "Because of …" often opens an ordinary sentence. */
export const REASON_OPENER =
  '(?:(?:(?:this is |that is )?because(?! of(?!\\p{L}))|потому что|так как|поскольку|тому що|оскільки|бо)(?!\\p{L})' +
  '|(?:explanation|reason|объяснение|пояснение|пояснення|причина):)';
const OPENS_REASON = new RegExp(`^${REASON_OPENER}`, 'iu');

const VERDICT =
  '(?:true|false|yes|no|correct|incorrect|not given|not stated' +
  '|верно|неверно|правда|ложь|истина|да|нет|правильно|неправильно|не указано|не сказано|нет данных|нет информации' +
  '|вірно|невірно|неправда|хибно|істина|так|ні|не вказано|не зазначено|немає даних)';
/** "Правда — это …" defines the word, so it is not a verdict with a reason. */
const VERDICT_FIRST = new RegExp(
  `^(${VERDICT})(?:[.!;:]\\s+|\\s+[—–-]\\s+(?!(?:это|це)(?!\\p{L}))|,?\\s+(?=${REASON_OPENER}))(\\S.*)$`, 'iu',
);
/** Another verdict on the line: answers to several statements ("True. False. True"). */
const VERDICT_AGAIN = new RegExp(`(?:^|[.!;,]\\s+|\\s[—–-]\\s+)${VERDICT}(?:$|[.!;,:]|\\s+[—–-]\\s)`, 'iu');

const FIRST_SENTENCE = /^(.*?[^.!?…])[.!]\s+(\S.*)$/u;
const NUMBER_WITH_REASON = new RegExp(`^([^\\p{L}]*\\d[^\\p{L}]*?),?\\s+(${REASON_OPENER}.*)$`, 'iu');
/** An initial or an abbreviation: the period belongs to it ("U.S.", "Pushkin A.", "1939 г."). */
const ENDS_WITH_INITIAL = /(?:^|[\s.])\p{L}$/u;
const NEXT_LIST_NUMBER = /[.;]\s+\d[\d.,:]*\.\s/;

const BOLD_VERDICT = new RegExp(`^\\*\\*(${VERDICT})\\*\\*(?=\\s+\\p{Lu})`, 'iu');

/** Models often make the answer bold, with or without its period. */
export function withoutBoldStart(line: string): string {
  return line.replace(BOLD_VERDICT, '$1.').replace(/^\*\*([^*]+)\*\*/, '$1');
}

/** Whether the text after an answer says something about it: a sentence, a formula or an explicit "because". */
export function isReason(text: string): boolean {
  return OPENS_REASON.test(text) || /[=≠≈<>≤≥]/.test(text) || (/^\p{L}/u.test(text) && (text.match(/\p{L}{2,}/gu)?.length ?? 0) >= 2);
}

/** A number, date or formula in single letters ("3.5", "x = 2") followed by a sentence. */
function isNumberWithReason(answer: string, reason: string): boolean {
  if (/^\$[^$]+\$$/.test(answer)) return /^\p{Lu}/u.test(reason) && isReason(reason);
  if (!/\d/.test(answer) || /\p{L}{2}|\p{L}\./u.test(answer) || NEXT_LIST_NUMBER.test(reason)) return false;
  // "2. Paris" is a list number or an option label, "42. 6 × 7 = 42" is a result.
  if (/^\d$/.test(answer)) return false;
  if (new RegExp(`=\\s*${RegExp.escape(answer)}(?![.,]?\\d)`).test(reason)) return true;
  return !/^\d\d$/.test(answer) && /^\p{Lu}/u.test(reason) && (reason.match(/\p{L}{2,}/gu)?.length ?? 0) >= 3;
}

/** "**Paris.** It is the capital of France": the bold shows where a short answer ends. */
const BOLD_ANSWER = /^\*\*([^*]+?)(?:[.!]\*\*|\*\*[.!])\s+(\p{Lu}[^*]*)$/u;

/** Splits an answer to a question without options into the answer and its reason, or returns null to keep it whole. */
export function splitReason(line: string): SplitAnswer | null {
  const bold = BOLD_ANSWER.exec(line);
  if (bold && bold[1]!.split(/\s+/).length <= 4 && !VERDICT_AGAIN.test(bold[2]!) && (bold[2]!.match(/\p{L}{2,}/gu)?.length ?? 0) >= 3) {
    return { answer: bold[1]!, reason: bold[2]! };
  }
  const text = withoutBoldStart(line);
  const verdict = VERDICT_FIRST.exec(text);
  if (verdict) {
    const [, answer, reason] = verdict as unknown as [string, string, string];
    return isReason(reason) && !VERDICT_AGAIN.test(reason) ? { answer, reason } : null;
  }
  const number = NUMBER_WITH_REASON.exec(text);
  if (number && /[\d%)°]$/.test(number[1]!)) return { answer: number[1]!, reason: number[2]! };

  const sentence = FIRST_SENTENCE.exec(text);
  if (!sentence) return null;
  const [, answer, reason] = sentence as unknown as [string, string, string];
  if (ENDS_WITH_INITIAL.test(answer)) return null;
  const because = /^\p{Lu}/u.test(reason) && OPENS_REASON.test(reason) && !/^\(?\d{1,2}\)?$/.test(answer) && answer.split(/\s+/).length <= 4;
  return because || isNumberWithReason(answer, reason) ? { answer, reason } : null;
}
