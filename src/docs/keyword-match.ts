/** The relevance gate for search keywords that an AI suggested (see keywords.ts). */
import { conceptOf } from './query-expansion';
import { isStopWord, normalizeText, splitCodeIdentifier, stemWord } from './tokenizer';
import type { IndexedChunk, LoadedSetIndex } from './types';

/** Words any textbook uses. They never attach a document, alone or together. */
const GENERIC = new Set((
  'time value number result method system process problem example type kind part work use change level state form amount ' +
  'size length height width depth speed rate order step point case condition function data information object element ' +
  'group set list name word text page task test table figure image model rule law property factor effect cause reason ' +
  'difference meaning definition concept theory principle structure analysis question subject course lecture student ' +
  'history teacher book day hour minute second year month week place room person people world country city price cost money ' +
  'distance weight maximum minimum average standard basic general main important unit measure measurement control ' +
  'время значение число результат метод система процесс проблема пример тип вид часть работа изменение уровень состояние ' +
  'форма количество размер длина высота ширина глубина скорость порядок шаг точка случай условие функция данные ' +
  'информация объект элемент группа список имя слово текст страница задача задание тест таблица рисунок модель правило ' +
  'закон свойство фактор эффект причина разница смысл определение понятие теория принцип структура анализ вопрос предмет ' +
  'история курс лекция студент преподаватель книга день час минута секунда год месяц неделя место человек люди мир страна город ' +
  'цена стоимость деньги расстояние вес максимум минимум среднее основной общий единица измерение управление ' +
  'час значення число результат метод система процес проблема приклад тип вид частина робота зміна рівень стан форма ' +
  'кількість розмір довжина висота ширина глибина швидкість порядок крок точка випадок умова функція дані інформація ' +
  'об\'єкт елемент група список ім\'я слово текст сторінка задача завдання тест таблиця рисунок модель правило закон ' +
  'властивість чинник ефект причина різниця сенс визначення поняття теорія принцип структура аналіз питання предмет курс ' +
  'історія лекція студент викладач книга день година хвилина секунда рік місяць тиждень місце людина люди світ країна місто ціна ' +
  'вартість гроші відстань вага максимум мінімум середнє основний загальний одиниця вимірювання керування'
).split(' ').map((word) => stemWord(normalizeText(word))));

export interface KeywordTerm {
  stems: string[];
  /**
   * Specific enough to attach a passage on its own when it is rare: a phrase, an abbreviation or an identifier.
   * One ordinary word is not: it often has another meaning there.
   */
  strong: boolean;
}

function stemSequence(text: string): string[] {
  const stems: string[] = [];
  for (const raw of text.normalize('NFKC').replace(/[ʼ’`]/g, "'").match(/[\p{L}\p{N}_]+(?:'\p{L}+)*/gu) ?? []) {
    for (const part of splitCodeIdentifier(raw)) {
      if (part.length > 1 && !isStopWord(part)) stems.push(stemWord(part));
    }
  }
  return stems;
}

/** Keywords as stems, without generic ones and without terms that the set never mentions. */
export function prepareKeywords(keywords: readonly string[], index: LoadedSetIndex): KeywordTerm[] {
  const terms = new Map<string, KeywordTerm>();
  for (const keyword of keywords) {
    const whole = normalizeText(keyword);
    // Prefer an identifier such as `HTTP2` as written.
    const stems = index.df.has(whole) ? [whole] : [...new Set(stemSequence(keyword))];
    if (!stems.length || stems.every((stem) => GENERIC.has(stem)) || !stems.every((stem) => index.df.has(stem))) continue;
    // "B-tree" loses its letter, so what is left says less than the term did.
    const lossy = stems[0] !== whole && /(?:^|[^\p{L}\p{N}])[\p{L}\p{N}](?:$|[^\p{L}\p{N}])/u.test(keyword);
    const strong = !lossy && (stems.length > 1 || /\p{Lu}{2}|\p{Ll}\p{Lu}|[\d_]/u.test(keyword));
    terms.set(stems.join(' '), { stems, strong });
  }
  return [...terms.values()];
}

const sequences = new WeakMap<IndexedChunk, string[]>();

function contains(chunk: IndexedChunk, { stems }: KeywordTerm): boolean {
  if (!stems.every((stem) => chunk.tf[stem] || chunk.headingTf[stem])) return false;
  if (stems.length === 1) return true;
  let sequence = sequences.get(chunk);
  if (!sequence) sequences.set(chunk, sequence = stemSequence(`${chunk.heading ?? ''}\n${chunk.text}`));
  // The words of a phrase must stand together, in any order.
  const reach = stems.length + 2;
  return sequence.some((stem, at) => stems.includes(stem) &&
    stems.every((other) => sequence.slice(at, at + reach).includes(other)));
}

/** At least two distinct matching terms in the passage, or one rare specific term. */
export function qualifiesByKeywords(chunk: IndexedChunk, terms: readonly KeywordTerm[], index: LoadedSetIndex): boolean {
  const matched = terms.filter((term) => contains(chunk, term)).sort((a, b) => b.stems.length - a.stems.length);
  const frequency = (term: KeywordTerm) => Math.min(...term.stems.map((stem) => index.df.get(stem) ?? Infinity));
  const total = index.chunks.length;
  if (matched.some((term) => term.strong && frequency(term) <= Math.max(1, Math.floor(total * 0.1)))) return true;
  // Translations and synonyms name one concept, so they count once.
  const seen = new Set<string>();
  let distinct = 0;
  for (const { stems } of matched) {
    const concepts = stems.filter((stem) => !GENERIC.has(stem)).map((stem) => conceptOf(stem) ?? stem);
    if (concepts.some((concept) => !seen.has(concept))) distinct++;
    for (const concept of concepts) seen.add(concept);
  }
  return distinct >= 2 && matched.some((term) => frequency(term) <= Math.max(1, Math.floor(total * 0.3)));
}
