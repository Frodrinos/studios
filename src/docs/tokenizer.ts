/**
 * Multilingual (EN / RU / UK) + code-aware tokenizer and lightweight stemmer.
 * Zero runtime dependencies; deterministic across browsers and Node.
 */

const STOP_WORDS = new Set([
  // English
  'a', 'an', 'the', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'where', 'why', 'how',
  'what', 'which', 'who', 'whom', 'whose', 'this', 'that', 'these', 'those', 'is', 'are', 'was',
  'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would',
  'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'of', 'in', 'on', 'at', 'to', 'for',
  'with', 'by', 'from', 'about', 'into', 'over', 'after', 'under', 'between', 'through', 'during',
  'without', 'before', 'as', 'not', 'no', 'yes', 'so', 'than', 'too', 'very', 'just', 'only',
  'also', 'it', 'its', 'they', 'them', 'their', 'we', 'us', 'our', 'you', 'your', 'he', 'she',
  'his', 'her', 'me', 'my', 'i', 'there', 'here', 'all', 'any', 'both', 'each', 'some', 'such',
  'more', 'most', 'other', 'tell', 'explain', 'please', 'give', 'show', 'describe', 'question',
  'answer', 'following', 'correct', 'option', 'choose', 'select', 'true', 'false',
  // Russian
  'и', 'в', 'во', 'не', 'что', 'он', 'на', 'я', 'с', 'со', 'как', 'а', 'то', 'все', 'она', 'так',
  'его', 'но', 'да', 'ты', 'к', 'у', 'же', 'вы', 'за', 'бы', 'по', 'только', 'ее', 'мне', 'было',
  'вот', 'от', 'меня', 'еще', 'нет', 'о', 'из', 'ему', 'теперь', 'когда', 'даже', 'ну', 'вдруг',
  'ли', 'если', 'уже', 'или', 'ни', 'быть', 'был', 'него', 'до', 'вас', 'нибудь', 'опять', 'уж',
  'вам', 'ведь', 'там', 'потом', 'себя', 'ничего', 'ей', 'может', 'они', 'тут', 'где', 'есть',
  'надо', 'ней', 'для', 'мы', 'тебя', 'их', 'чем', 'была', 'сам', 'чтоб', 'без', 'будто', 'чего',
  'раз', 'тоже', 'себе', 'под', 'будет', 'ж', 'тогда', 'кто', 'этот', 'того', 'потому', 'этого',
  'какой', 'какая', 'какие', 'какое', 'совсем', 'ним', 'здесь', 'этом', 'один', 'почти', 'мой',
  'тем', 'чтобы', 'нее', 'сейчас', 'были', 'куда', 'зачем', 'всех', 'никогда', 'можно', 'при',
  'наконец', 'два', 'об', 'другой', 'хоть', 'после', 'над', 'больше', 'тот', 'через', 'эти', 'нас',
  'про', 'всего', 'них', 'какая', 'много', 'разве', 'три', 'эту', 'моя', 'впрочем', 'хорошо',
  'свою', 'этой', 'перед', 'иногда', 'лучше', 'чуть', 'том', 'нельзя', 'такой', 'им', 'более',
  'всегда', 'конечно', 'всю', 'между', 'почему', 'это', 'объясни', 'объясните', 'расскажи',
  'расскажите', 'скажи', 'скажите', 'пожалуйста', 'вопрос', 'ответ', 'выберите', 'укажите',
  // Ukrainian
  'і', 'й', 'та', 'в', 'у', 'не', 'що', 'він', 'на', 'я', 'з', 'із', 'зі', 'як', 'а', 'то', 'все',
  'всі', 'вона', 'так', 'його', 'але', 'ти', 'до', 'ж', 'ви', 'за', 'би', 'б', 'по', 'тільки',
  'лише', 'її', 'мені', 'було', 'ось', 'від', 'мене', 'ще', 'ні', 'про', 'йому', 'тепер', 'коли',
  'навіть', 'ну', 'чи', 'якщо', 'вже', 'або', 'бути', 'був', 'нього', 'вас', 'вам', 'адже',
  'там', 'потім', 'себе', 'нічого', 'їй', 'може', 'вони', 'тут', 'де', 'є', 'треба', 'неї', 'для',
  'ми', 'тебе', 'їх', 'чим', 'була', 'сам', 'щоб', 'без', 'ніби', 'чого', 'раз', 'теж', 'також',
  'собі', 'під', 'буде', 'тоді', 'хто', 'цей', 'ця', 'це', 'ці', 'того', 'тому', 'цього', 'який',
  'яка', 'які', 'яке', 'зовсім', 'ним', 'цьому', 'один', 'майже', 'мій', 'тим', 'зараз', 'були',
  'куди', 'навіщо', 'чому', 'всіх', 'ніколи', 'можна', 'при', 'інший', 'хоч', 'після', 'над',
  'більше', 'той', 'через', 'нас', 'них', 'багато', 'цю', 'моя', 'свою', 'цієї', 'перед', 'іноді',
  'краще', 'тому', 'такий', 'їм', 'більш', 'завжди', 'між', 'поясни', 'поясніть', 'розкажи',
  'розкажіть', 'скажи', 'скажіть', 'будь', 'ласка', 'питання', 'відповідь', 'оберіть', 'вкажіть',
]);

// Ordered longest-first so compound inflections strip cleanly.
const CYRILLIC_SUFFIXES = [
  'уватися', 'юватися', 'ировать', 'оваться', 'ізацією', 'изацией', 'ізації', 'ізацію', 'ізація', 'изации', 'изацию', 'изация',
  'ування', 'ювання', 'ование', 'евание', 'еннями', 'аннями', 'остями', 'остью',
  'ання', 'ення', 'іння', 'ості', 'ість', 'ость', 'ение', 'ание', 'иями', 'енню', 'анню',
  'ивний', 'ивный', 'ивная', 'ивное', 'ивные', 'ивних', 'ивных', 'ивною', 'ивной',
  'альний', 'альный', 'альная', 'альное', 'альні', 'альные',
  'ями', 'ами', 'ові', 'ови', 'ого', 'ому', 'ему', 'его', 'ими', 'ыми', 'іми',
  'ити', 'ати', 'яти', 'ути', 'ють', 'ать', 'ять', 'іть', 'ить', 'еть',
  'ия', 'ии', 'ию', 'ія', 'ії', 'ію',
  'ий', 'ый', 'ій', 'ая', 'яя', 'ое', 'ее', 'ою', 'ею', 'ів', 'їв', 'ей', 'ов', 'ев',
  'ом', 'ем', 'ам', 'ям', 'ах', 'ях', 'ої', 'єї', 'их', 'ых', 'іх', 'ся', 'сь', 'ти', 'ть',
  'ут', 'ют', 'ат', 'ят', 'ет', 'ит', 'у', 'ю', 'а', 'я', 'о', 'е', 'и', 'ы', 'і', 'ї',
];

const ENGLISH_SUFFIXES = [
  'izations', 'ization', 'ational', 'fulness', 'iveness', 'ousness',
  'ements', 'ement', 'ments', 'ation', 'ition', 'ating', 'izing', 'ising',
  'ively', 'ities', 'ility', 'ness', 'ment', 'able', 'ible', 'tion', 'sion', 'ally',
  'ings', 'ing', 'ied', 'ies', 'ers', 'est', 'ous', 'ive', 'ize', 'ise', 'ity', 'ful',
  'al', 'ed', 'er', 'es', 'ly', 's',
];

const CYRILLIC_RE = /\p{Script=Cyrillic}/u;
const RAW_TOKEN_RE = /[\p{L}\p{N}_]+(?:['’ʼ`][\p{L}]+)*/gu;
const HAS_CODE_SHAPE_RE = /[A-Z][a-z]|[a-z][A-Z]|_|\d/;

/** Normalizes text: NFKC, apostrophe folding, lowercase, Russian `ё -> е`. */
export function normalizeText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[ʼ’`]/g, "'")
    .toLowerCase()
    .replace(/ё/g, 'е');
}

export function isStopWord(token: string): boolean {
  return STOP_WORDS.has(token);
}

/** Splits camelCase / PascalCase / snake_case / alpha-digit identifiers into lowercase components. */
export function splitCodeIdentifier(raw: string): string[] {
  const parts: string[] = [];
  for (const snakePart of raw.split('_')) {
    if (!snakePart) continue;
    const camelSplit = snakePart
      .replace(/([\p{Ll}\p{N}])([\p{Lu}])/gu, '$1 $2')
      .replace(/([\p{Lu}]+)([\p{Lu}][\p{Ll}])/gu, '$1 $2')
      .replace(/([\p{L}])(\d)/gu, '$1 $2')
      .replace(/(\d)([\p{L}])/gu, '$1 $2')
      .split(/\s+/);
    for (const piece of camelSplit) {
      if (piece) parts.push(normalizeText(piece));
    }
  }
  return parts;
}

/** Lightweight deterministic suffix stemmer for EN / RU / UK. */
export function stemWord(word: string): string {
  if (word.length < 4 || word.includes('_') || /\d/.test(word)) return word;
  if (CYRILLIC_RE.test(word)) {
    const clean = word.replace(/'/g, '');
    for (const suffix of CYRILLIC_SUFFIXES) {
      if (clean.endsWith(suffix)) {
        const minStem = suffix.length <= 2 ? 4 : 3;
        if (clean.length - suffix.length >= minStem) {
          return clean.slice(0, -suffix.length);
        }
      }
    }
    return clean;
  }
  // English / Latin
  if (word.endsWith('ss') || word.endsWith('us') || word.endsWith('is')) return word;
  for (const suffix of ENGLISH_SUFFIXES) {
    if (word.endsWith(suffix)) {
      const minStem = suffix.length <= 2 ? 4 : 3;
      if (word.length - suffix.length >= minStem) {
        let stem = word.slice(0, -suffix.length);
        if ((suffix === 'ing' || suffix === 'ed' || suffix === 'er') && stem.length >= 4 && stem.at(-1) === stem.at(-2)) {
          const ch = stem.at(-1)!;
          if (!'lsz'.includes(ch)) stem = stem.slice(0, -1);
        }
        return stem;
      }
    }
  }
  return word;
}

export interface TokenizedResult {
  /** Stemmed term frequencies (for BM25). */
  tf: Record<string, number>;
  /** Total stemmed token count. */
  tokenLen: number;
  /** Exact normalized (unstemmed) meaningful terms & code identifiers. */
  exactTerms: Set<string>;
  /** True for tokens that look like code identifiers (camelCase, snake_case, digits). */
  codeIdentifiers: Set<string>;
}

/** Tokenizes text into stemmed term frequencies and exact unstemmed identifiers. */
export function tokenizeText(text: string): TokenizedResult {
  const tf: Record<string, number> = Object.create(null) as Record<string, number>;
  const exactTerms = new Set<string>();
  const codeIdentifiers = new Set<string>();
  let tokenLen = 0;

  if (!text) return { tf, tokenLen, exactTerms, codeIdentifiers };
  const nfkc = text.normalize('NFKC').replace(/[ʼ’`]/g, "'");
  const matches = nfkc.match(RAW_TOKEN_RE);
  if (!matches) return { tf, tokenLen, exactTerms, codeIdentifiers };

  const bump = (term: string) => {
    if (!term || term.length < 2 || STOP_WORDS.has(term)) return;
    tf[term] = (tf[term] ?? 0) + 1;
    tokenLen++;
  };

  for (const raw of matches) {
    const norm = raw.toLowerCase().replace(/ё/g, 'е');
    if (norm.length < 2) continue;
    const isCodeShape = HAS_CODE_SHAPE_RE.test(raw);
    if (!STOP_WORDS.has(norm)) {
      exactTerms.add(norm);
      if (isCodeShape) codeIdentifiers.add(norm);
    }

    const parts = splitCodeIdentifier(raw);
    if (parts.length > 1) {
      // Keep the joined identifier AND its stemmed subparts so both `mergeSort` and `sort` match.
      bump(norm);
      for (const part of parts) {
        if (part.length < 2 || STOP_WORDS.has(part)) continue;
        exactTerms.add(part);
        bump(stemWord(part));
      }
    } else {
      if (STOP_WORDS.has(norm)) continue;
      const stemmed = stemWord(norm);
      bump(stemmed);
    }
  }

  return { tf, tokenLen, exactTerms, codeIdentifiers };
}

/** Character 3-grams for ASR/OCR fuzzy vocabulary lookup. */
export function charNgrams(term: string, n = 3): Set<string> {
  const out = new Set<string>();
  if (term.length < n) {
    if (term.length > 0) out.add(term);
    return out;
  }
  for (let i = 0; i <= term.length - n; i++) {
    out.add(term.slice(i, i + n));
  }
  return out;
}

/** Dice similarity between two n-gram sets (0..1). */
export function ngramSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const gram of small) {
    if (large.has(gram)) shared++;
  }
  return (2 * shared) / (a.size + b.size);
}
