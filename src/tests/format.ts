/**
 * Turns a model's Tests answer string (and optional parsed OCR options) into the structured view data for the
 * Tests card: single-choice hero line, multi-select summary + option badges, plain direct answer, or plain prose.
 */
import type { AnswerLanguage, ScreenText } from '@/src/core/contracts';
import {
  answerLine,
  CHOICE_LIST_SEP,
  parseAnswerLabelSelection,
  SEGMENT_PUNCTUATED_LABEL,
} from '@/src/ocr/choice';
import { labelKey } from '@/src/ocr/structure';
import { getTestsStrings } from './i18n';
import type { ParsedTestsAnswer, TestsMultiItem } from './messages';

function cleanBadge(label: string): string {
  return label.replace(/[^0-9A-Za-zА-ЯЁЄІЇҐа-яёєіїґ]/g, '').toUpperCase();
}

/** Splits the model output into its first non-empty line and the remaining explanation lines. */
function splitFirstLine(raw: string): { first: string; rest: string } {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  const firstIndex = lines.findIndex((line) => line.trim().length > 0);
  if (firstIndex < 0) return { first: '', rest: '' };
  const first = lines[firstIndex]!.trim();
  const rest = lines
    .slice(firstIndex + 1)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
  return { first, rest };
}

/** Parses a multi-select answer line into structured badge+text items when options are known or unambiguously labelled. */
function parseMultiItems(line: string, screenText?: ScreenText): TestsMultiItem[] {
  const selection = parseAnswerLabelSelection(line);
  if (selection.keys.length < 2) return [];
  const uniqueKeys = [...new Set(selection.keys)];
  if (uniqueKeys.length < 2) return [];

  const hasOptions = Boolean(screenText?.options.length);
  // Without real option context, only turn unambiguous punctuated labels (e.g. "A) ..., C) ...") into badges;
  // bare numbers/decimals like "1.5, 2.5" or "2, 3" stay plain direct answers.
  if (!hasOptions && !selection.punctuated) return [];

  const byKey = new Map(
    (screenText?.options ?? [])
      .filter((opt) => opt.label)
      .map((opt) => [labelKey(opt.label), opt]),
  );
  if (hasOptions && byKey.size > 0 && !uniqueKeys.every((key) => byKey.has(key))) {
    return [];
  }

  // Extract inline "A) text, C) text" segments (including "B] text" and localized conjunctions).
  // Prefer the model's clean inline text over OCR text (e.g. "TCP" over garbled OCR "ТСР") once validated.
  const inlineParts = line.split(CHOICE_LIST_SEP).map((part) => part.trim()).filter(Boolean);
  const inlineMap = new Map<string, string>();
  let currentKey: string | undefined;
  for (const part of inlineParts) {
    const match = SEGMENT_PUNCTUATED_LABEL.exec(part);
    if (match) {
      currentKey = labelKey(match[1]!);
      const body = (match[4] ?? '').trim();
      if (body) inlineMap.set(currentKey, body);
    } else if (currentKey) {
      const existing = inlineMap.get(currentKey);
      if (existing) inlineMap.set(currentKey, `${existing}, ${part}`);
    }
  }

  return uniqueKeys.map((key) => {
    const ocrOpt = byKey.get(key);
    const badge = ocrOpt ? cleanBadge(ocrOpt.label) : key;
    const text = inlineMap.get(key) || ocrOpt?.text || '';
    return { badge, text };
  });
}

export function formatTestsAnswer(
  raw: string,
  language: AnswerLanguage,
  screenText?: ScreenText,
): ParsedTestsAnswer {
  const trimmed = raw.trim();
  const prefix = getTestsStrings(language).answer.prefix;
  const { first, rest } = splitFirstLine(trimmed);
  const extracted = answerLine(first);

  if (extracted) {
    const copyText = `${prefix} ${extracted}${rest ? `\n${rest}` : ''}`;
    const multiItems = parseMultiItems(extracted, screenText);
    if (multiItems.length >= 2) {
      const summary = multiItems.map((item) => item.badge).join(', ');
      return {
        kind: 'multi',
        prefix,
        summary,
        items: multiItems,
        why: rest,
        copyText,
      };
    }

    if (screenText?.options.length) {
      return {
        kind: 'single',
        prefix,
        headline: extracted,
        why: rest,
        copyText,
      };
    }

    return {
      kind: 'plain-direct',
      prefix,
      headline: extracted,
      why: rest,
      copyText,
    };
  }

  return {
    kind: 'plain-prose',
    text: trimmed,
    copyText: trimmed,
  };
}
