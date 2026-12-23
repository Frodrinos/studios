/**
 * Pure multilingual BM25 retriever and relevance gate (no IndexedDB dependency).
 *
 * Exports:
 * - `buildSetIndex(chunks, meta?)`: builds an in-memory `LoadedSetIndex` from `IndexChunkInput[]`.
 * - `retrieve(index, query, budgetTokens)`: selects whole-doc mode (when fitting `wholeDocCapTokens`)
 *   or relevance-gated excerpts packed within `budgetTokens`.
 */
import {
  buildContextEnvelope,
  contextGuard,
  estimateContextTokens,
  type ContextDoc,
} from '@/src/prompts/context';
import { splitIntoSentenceSpans } from './chunker';
import { prepareKeywords, qualifiesByKeywords } from './keyword-match';
import { expansionText, expandQuery, matchExpansions } from './query-expansion';
import { charNgrams, ngramSimilarity, tokenizeText } from './tokenizer';
import type {
  IndexChunkInput,
  IndexedChunk,
  IndexedDocSummary,
  LoadedSetIndex,
  RetrievalManifestEntry,
  RetrievalQuery,
  RetrievalResult,
  RetrievedChunk,
} from './types';

const BM25_K1 = 1.2;
const BM25_B_PROSE = 0.75;
const BM25_B_CODE = 0.4;

const MAX_QUERY_TERMS = 24;
const FUZZY_MIN_TERM_LEN = 5;
const FUZZY_MIN_SIMILARITY = 0.6;
const FUZZY_MAX_EXPANSIONS = 3;

const TITLE_BOOST = 2.0;
const HEADING_BOOST = 1.5;
const EXACT_ID_BOOST = 1.5;

// Inverted 3-gram index cached weakly per LoadedSetIndex for O(1) ASR/OCR fuzzy lookup.
const invertedNgramCache = new WeakMap<LoadedSetIndex, Map<string, string[]>>();

const U_START = '(?<![\\p{L}\\p{N}_])';
const U_END = '(?![\\p{L}\\p{N}_])';

// Require explicit possessive/own-work intent (never broad phrases like "в кодировке" or "in the lab").
const OWN_WORK_QUERY_RE = new RegExp(
  `${U_START}(?:` +
    `(?:my|our|your)\\s+(?:lab|code|project|report|solution|implementation|function|files?|script|homework|assignment|slides?|notes?|repo)` +
    `|мо(?:й|я|ё|е|ей|ём|ем|его|ю|и|их)\\s+(?:лаб(?:а|е|у|ы|ой|ораторн[\\p{L}]+)?|код(?:а|е|у|ом)?|проект(?:а|е|у|ом)?|отч[её]т(?:а|е|у|ом)?|работ(?:а|е|у|ы|ой)|реализаци[июя]|скрипт(?:а|е|у|ом)?|файл(?:а|е|у|ы|ов|ах)?)` +
    `|(?:наш|ваш|тво)(?:ей|ём|ем|его|у|их|ий|я|е)?\\s+(?:лаб(?:а|е|у|ы|ой)?|код(?:а|е|у|ом)?|проект(?:а|е|у|ом)?|отч[её]т(?:а|е|у|ом)?|реализаци[июя]|файл(?:а|е|у|ы|ов|ах)?)` +
    `|мо(?:їй|єї|єму|го|ю|ї|їх|є|я|й)\\s+(?:лаб(?:а|і|у|и|ою|ораторн[\\p{L}]+)?|код(?:а|у|і|ом)?|про[єе]кт(?:а|у|і|ом)?|звіт(?:а|у|і|ом)?|робот(?:а|і|у|и|ою)|реалізаці[їюя]|файл(?:а|у|і|и|ів|ах)?)` +
    `|(?:наш|ваш|тво)(?:ій|ої|ого|ому|у|их|е)?\\s+(?:лаб(?:а|і|у|и|ою)?|код(?:а|у|і|ом)?|про[єе]кт(?:а|у|і|ом)?|звіт(?:а|у|і|ом)?|реалізаці[їюя]|файл(?:а|у|і|и|ів|ах)?)` +
  `)${U_END}`,
  'iu',
);

/** Standalone conversational turns only. Keep subject-bearing technical questions eligible. */
export function isLogistics(primary: string): boolean {
  const turn = primary.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
  return /^(?:(?:hi|hello|hey|thanks|thank you|how are you|what time is it|can (?:you|everyone) (?:hear|see) (?:me|us|my screen)|is (?:my|the) (?:mic|microphone|screen|audio) (?:on|working|visible))|(?:привет|привіт|спасибо|дякую|как дела|як справи|который час|котра година|сколько времени|(?:вы |ви )?(?:меня |мене )?(?:слышно|слышите|чути|чуєте)|(?:видно|видно ли) (?:мой |мій )?(?:экран|екран)))$/u.test(turn);
}

// Bare requests for a reason, next step, quantity or detail omit the object entirely.
const ELABORATION = /^(?:(?:а|і|и|and|but|so) )?(?:why|how so|then|what next|what else|how (?:many|much)(?: \p{L}+ per \p{L}+)?|please elaborate|tell me more|(?:почему|чому|зачем|навіщо)(?: так)?|(?:что|що) (?:дальше|далі|(?:(?:будет|буде) )?(?:с|з) \p{L}+)|(?:если|якщо) \p{L}+(?:ть|ти)(?: \p{L}+){0,2}|(?:(?:через |за )?(?:сколько|скільки)(?: \p{L}+)?|(?:сколько|скільки) (?:по|нужно|потрібно) \p{L}+|(?:яким|каким) \p{L}+)|(?:что|що) (?:теперь |тепер )?(?:можно|можна|\p{L}+(?:ем|ємо))(?: \p{L}+){0,2})$/u;

const WH = 'why|how|what|which|who|when|where|почему|чому|зачем|навіщо|как|як|что|що|какой|какая|какое|какие|який|яка|яке|які|который|котрий|котра|кто|хто|когда|коли|где|де|сколько|скільки';
const CONJ = 'and|but|or|so|а|и|і|й|но|але|или|або|чи';
const LEADING_CONJ = new RegExp(`^(?:${CONJ}) `, 'u');
const PRONOUN = 'you|me|i|we|ты|вы|я|мы|меня|тебя|вас|ти|ви|мене|тебе|ми';
// Turns without a predicate of their own: a bare interrogative (`Why not?`, `Як?`), a conjunction
// with a short phrase (`And in Java?`, `А второй?`), a choice among the previous items (`Which one is
// faster?`), a condition on the previous answer (`А если без стека?`), a clarification request
// (`What do you mean?`), `the same`, `ещё`, or a bare request for an example or more detail.
const FOLLOW_UP_TURN = new RegExp(
  `^(?:(?:${CONJ}) )?(?:${WH})(?: (?:not|so|then|exactly|нет|ні|так|же|ж|именно|саме|тогда|тоді))?$` +
    `|^(?:${CONJ}) (?!(?:${WH}|${PRONOUN})(?: |$))(?:(?:the|a|an) )?` +
    `(?:(?:in|for|with|on|about|without|в|во|для|с|со|без|на|про|у|з|із|о|об) )?\\p{L}[\\p{L}\\d]*(?: \\p{L}[\\p{L}\\d]*)?$` +
    `|(?:^| )(?:which|another|other|next|previous|last|first|second|third|the \\p{L}+) ones?(?: |$)` +
    `|^(?:(?:${CONJ}) )?(?:if|what if|если|якщо)(?: \\p{L}+){1,4}$` +
    `|^(?:what|how) do you mean$|^(?:(?:${CONJ}) )?(?:что|що) (?:ты |вы |ти |ви )?(?:имеешь|имеете|маєш|маєте) (?:в виду|на увазі)$` +
    `|(?:^| )(?:the same|то же самое|те ж саме|те саме|так само)(?: |$)` +
    `|^(?:(?:${CONJ}) )?(?:еще|ещё|ще)(?: (?:один|одна|одно|раз|пример|приклад|вариант|варіант|способ|спосіб))?$` +
    `|^(?:(?:can you |could you )?(?:please )?(?:explain|elaborate|give (?:me )?an example|show an example)(?: more| in more detail)?` +
    `|(?:one more|another) example|(?:an |for )?example|more details?|in more detail` +
    `|(?:приведи|приведите|наведи|наведіть) (?:пример|приклад)|пример|например|приклад|наприклад` +
    `|(?:объясни|объясните|поясни|поясните|поясніть)(?: (?:подробнее|подробней|детальніше|докладніше))?` +
    `|(?:по)?подробнее|подробней|детальніше|докладніше)(?: (?:please|пожалуйста|будь ласка))?$`,
  'u',
);

const ANAPHORA_CUE_RE = new RegExp(
  `${U_START}(?:` +
    `it|its|they|them|their|this|that|these|those|there` +
    `|он|она|оно|они|его|ее|её|их|ним|нем|нём|ней|них|это|эта|этот|эти|этом|этой|этого|такой|такая|такие|тогда|именно` +
    `|він|вона|воно|вони|його|її|їх|ним|ньому|ній|них|це|ця|цей|ці|цьому|цієї|цього|такий|така|такі|тоді|саме` +
  `)${U_END}`,
  'iu',
);

function getInvertedNgrams(index: LoadedSetIndex): Map<string, string[]> {
  let map = invertedNgramCache.get(index);
  if (map) return map;
  map = new Map<string, string[]>();
  for (const term of index.vocab) {
    if (term.length < 4) continue;
    const grams = index.vocabNgrams.get(term);
    if (!grams) continue;
    for (const gram of grams) {
      let bucket = map.get(gram);
      if (!bucket) {
        bucket = [];
        map.set(gram, bucket);
      }
      bucket.push(term);
    }
  }
  invertedNgramCache.set(index, map);
  return map;
}

/** Builds a pure in-memory BM25 index from raw or pre-tokenized chunks (no IndexedDB required). */
export function buildSetIndex(
  inputChunks: readonly IndexChunkInput[],
  meta?: { setId?: string; setName?: string; revision?: number },
): LoadedSetIndex {
  const targetSetId = meta?.setId;
  const filteredInput = targetSetId
    ? inputChunks.filter((chunk) => chunk.setId === targetSetId)
    : inputChunks;
  const docOrderMap = new Map<string, number>();
  let nextDocOrder = 0;

  const orderedInput = filteredInput.map((chunk) => {
    let order = chunk.docOrder;
    if (order === undefined) {
      order = docOrderMap.get(chunk.docId);
      if (order === undefined) {
        order = nextDocOrder++;
        docOrderMap.set(chunk.docId, order);
      }
    }
    return { chunk, order };
  });

  orderedInput.sort((a, b) => a.order - b.order || a.chunk.index - b.chunk.index);

  const chunks: IndexedChunk[] = [];
  const docMap = new Map<string, IndexedDocSummary>();
  const df = new Map<string, number>();
  const exactDf = new Map<string, number>();
  let totalChunkLen = 0;

  for (const { chunk, order } of orderedInput) {
    // Counts read from IndexedDB inherit from Object.prototype, where "constructor" is always present.
    const tokenizedBody = chunk.tf && chunk.tokenLen !== undefined
      ? { tf: Object.assign(Object.create(null) as Record<string, number>, chunk.tf), tokenLen: chunk.tokenLen, exactTerms: tokenizeText(chunk.text).exactTerms }
      : tokenizeText(chunk.text);
    const tokenizedTitle = tokenizeText(chunk.docTitle);
    const tokenizedHeading = tokenizeText(chunk.heading ?? '');

    const exactTerms = new Set<string>([
      ...tokenizedBody.exactTerms,
      ...tokenizedTitle.exactTerms,
      ...tokenizedHeading.exactTerms,
    ]);

    const overlapPrefixChars = chunk.overlapPrefixChars ?? 0;
    const approxTokens = chunk.approxTokens ?? estimateContextTokens(chunk.text);
    const indexed: IndexedChunk = {
      id: chunk.id,
      setId: chunk.setId,
      docId: chunk.docId,
      docTitle: chunk.docTitle,
      docKind: chunk.docKind,
      docOrder: order,
      index: chunk.index,
      ...(chunk.heading ? { heading: chunk.heading } : {}),
      ...(chunk.location ? { location: chunk.location } : {}),
      text: chunk.text,
      overlapPrefixChars,
      approxTokens,
      tf: tokenizedBody.tf,
      titleTf: tokenizedTitle.tf,
      headingTf: tokenizedHeading.tf,
      exactTerms,
      tokenLen: tokenizedBody.tokenLen,
    };

    const pos = chunks.length;
    chunks.push(indexed);
    totalChunkLen += indexed.tokenLen;

    // Update DF across body + title + heading terms.
    const seenTerms = new Set<string>([
      ...Object.keys(indexed.tf),
      ...Object.keys(indexed.titleTf),
      ...Object.keys(indexed.headingTf),
    ]);
    for (const term of seenTerms) {
      df.set(term, (df.get(term) ?? 0) + 1);
    }
    for (const exact of exactTerms) {
      exactDf.set(exact, (exactDf.get(exact) ?? 0) + 1);
    }

    let docSummary = docMap.get(chunk.docId);
    if (!docSummary) {
      docSummary = {
        docId: chunk.docId,
        title: chunk.docTitle,
        kind: chunk.docKind,
        order,
        approxTokens: 0,
        headings: [],
        chunkPositions: [],
      };
      docMap.set(chunk.docId, docSummary);
    }
    docSummary.chunkPositions.push(pos);
    const nonOverlapText = chunk.text.slice(overlapPrefixChars);
    docSummary.approxTokens += estimateContextTokens(nonOverlapText);
    if (chunk.heading && docSummary.headings.length < 8 && !docSummary.headings.includes(chunk.heading)) {
      docSummary.headings.push(chunk.heading);
    }
  }

  const docs = [...docMap.values()].sort((a, b) => a.order - b.order || a.docId.localeCompare(b.docId));
  const totalTokens = docs.reduce((sum, d) => sum + d.approxTokens, 0);
  const vocab = [...df.keys()];
  const vocabNgrams = new Map<string, Set<string>>();
  for (const term of vocab) {
    if (term.length >= 4) vocabNgrams.set(term, charNgrams(term, 3));
  }

  const index: LoadedSetIndex = {
    setId: meta?.setId ?? chunks[0]?.setId ?? '',
    setName: meta?.setName ?? '',
    revision: meta?.revision ?? 0,
    chunks,
    docs,
    totalTokens,
    df,
    exactDf,
    avgChunkLen: chunks.length > 0 ? totalChunkLen / chunks.length : 1,
    vocab,
    vocabNgrams,
  };
  // Pre-build inverted n-gram index once so warm queries never scan vocab.
  getInvertedNgrams(index);
  return index;
}

interface QueryTermEntry {
  term: string;
  weight: number;
  source: 'primary' | 'secondary' | 'topic' | 'fuzzy' | 'keyword';
  /** Similarity score for fuzzy expansions (1.0 for exact stemmed terms). */
  similarity: number;
}

function buildManifest(index: LoadedSetIndex): RetrievalManifestEntry[] {
  return index.docs.slice(0, 40).map((doc) => ({
    title: doc.title,
    headings: doc.headings.slice(0, 4),
  }));
}

function estimateManifestTokens(manifest: RetrievalManifestEntry[]): number {
  let chars = 40;
  for (const entry of manifest) {
    chars += entry.title.length + 4;
    for (const h of entry.headings) chars += h.length + 2;
  }
  return Math.ceil(chars / 3.2);
}

/** True when the question explicitly asks about the user's own uploaded lab/project/code/report. */
export function isOwnWorkQuery(primary: string): boolean {
  return OWN_WORK_QUERY_RE.test(primary);
}

function isEllipticalFollowUp(primary: string, primaryMeaningfulCount: number): boolean {
  const trimmed = primary.trim();
  if (!trimmed) return false;
  const words = trimmed.split(/\s+/).length;
  if (words > 9 || primaryMeaningfulCount > 3) return false;
  const turn = trimmed.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
  if (isLogistics(turn) || isLogistics(turn.replace(LEADING_CONJ, ''))) return false;
  return ANAPHORA_CUE_RE.test(trimmed) || ELABORATION.test(turn) || FOLLOW_UP_TURN.test(turn);
}

/** The previous turn, when `primary` cannot be searched without it. */
export function previousTurnFor(primary: string, secondary: string | undefined): string | undefined {
  const previous = secondary?.trim();
  return previous && isEllipticalFollowUp(primary, Object.keys(tokenizeText(primary).tf).length) ? previous : undefined;
}

function idf(nChunks: number, docFreq: number): number {
  return Math.log(1 + (nChunks - docFreq + 0.5) / (docFreq + 0.5));
}

function jaccardTf(a: Record<string, number>, b: Record<string, number>): number {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length === 0 || keysB.length === 0) return 0;
  const setB = new Set(keysB);
  let shared = 0;
  for (const k of keysA) {
    if (setB.has(k)) shared++;
  }
  return shared / (keysA.length + keysB.length - shared);
}

function expandFuzzyTerms(index: LoadedSetIndex, term: string): Array<{ target: string; similarity: number }> {
  if (term.length < FUZZY_MIN_TERM_LEN) return [];
  const inverted = getInvertedNgrams(index);
  const qGrams = charNgrams(term, 3);
  const candidateCounts = new Map<string, number>();

  for (const gram of qGrams) {
    const bucket = inverted.get(gram);
    if (!bucket) continue;
    for (const vocabTerm of bucket) {
      candidateCounts.set(vocabTerm, (candidateCounts.get(vocabTerm) ?? 0) + 1);
    }
  }

  const hits: Array<{ target: string; similarity: number }> = [];
  for (const [candidate, shared] of candidateCounts) {
    if (shared < 2) continue;
    if (Math.abs(candidate.length - term.length) > Math.max(3, Math.floor(term.length * 0.4))) continue;
    const candGrams = index.vocabNgrams.get(candidate);
    if (!candGrams) continue;
    const sim = ngramSimilarity(qGrams, candGrams);
    // Require either shared leading char or high overlap to limit false-positive ASR expansions.
    const sameLead = candidate[0] === term[0];
    if (sim >= (sameLead ? FUZZY_MIN_SIMILARITY : 0.72)) {
      hits.push({ target: candidate, similarity: sim });
    }
  }

  hits.sort((a, b) => b.similarity - a.similarity || a.target.localeCompare(b.target));
  return hits.slice(0, FUZZY_MAX_EXPANSIONS);
}

/**
 * Retrieves relevant documents/excerpts from a `LoadedSetIndex` within `budgetTokens`.
 * Pure and deterministic (no I/O, no IndexedDB).
 */
export function retrieve(
  index: LoadedSetIndex,
  query: RetrievalQuery,
  budgetTokens: number,
): RetrievalResult {
  const emptyResult = (manifest?: RetrievalManifestEntry[]): RetrievalResult => ({
    mode: 'none',
    chunks: [],
    ranked: [],
    docs: [],
    sources: [],
    ...(manifest?.length ? { manifest } : {}),
    cacheable: false,
    estimatedTokens: manifest?.length ? estimateManifestTokens(manifest) : 0,
    qualified: false,
  });

  if (index.chunks.length === 0 || budgetTokens <= 0) {
    return emptyResult();
  }

  const guardTokens = estimateContextTokens(contextGuard(query.path, { compact: Boolean(query.compact) }));
  if (guardTokens >= budgetTokens) {
    return emptyResult();
  }

  const measureEnvelopeTotal = (
    mode: 'full' | 'excerpts',
    docs: ContextDoc[],
    manifest?: RetrievalManifestEntry[],
  ): number => {
    const envelope = buildContextEnvelope({
      mode,
      setName: index.setName || index.setId || 'Documents',
      docs,
      ...(manifest?.length ? { manifest } : {}),
    });
    return estimateContextTokens(envelope) + guardTokens;
  };

  const wholeCap = query.compact ? 0 : (query.wholeDocCapTokens ?? 0);
  if (wholeCap > 0 && index.totalTokens > 0 && index.totalTokens <= wholeCap) {
    // Byte-stable whole-document mode: deterministic document order, lossless text reconstruction.
    const docs: ContextDoc[] = [];
    const chunks: RetrievedChunk[] = [];
    const sources: string[] = [];

    for (let i = 0; i < index.docs.length; i++) {
      const doc = index.docs[i]!;
      const docChunks = doc.chunkPositions.map((pos) => index.chunks[pos]!);
      const fullText = docChunks.map((c) => c.text.slice(c.overlapPrefixChars)).join('');
      const firstLoc = docChunks[0]?.location;
      const lastLoc = docChunks.at(-1)?.location;
      const location = firstLoc && lastLoc && firstLoc !== lastLoc ? `${firstLoc}..${lastLoc}` : firstLoc;

      docs.push({
        index: i + 1,
        title: doc.title,
        kind: doc.kind,
        ...(location ? { location } : {}),
        text: fullText,
      });
      sources.push(doc.title);
      for (const c of docChunks) {
        chunks.push({
          chunkId: c.id,
          docId: c.docId,
          docTitle: c.docTitle,
          docKind: c.docKind,
          chunkIndex: c.index,
          ...(c.heading ? { heading: c.heading } : {}),
          ...(c.location ? { location: c.location } : {}),
          text: c.text,
          score: 1,
          approxTokens: c.approxTokens,
        });
      }
    }

    // Verify final escaped envelope + guard fits wholeCap (and budgetTokens when wholeCap <= budgetTokens).
    const fullTokens = measureEnvelopeTotal('full', docs);
    if (fullTokens <= wholeCap) {
      return {
        mode: 'full',
        chunks,
        ranked: chunks.slice(0, 10),
        docs,
        sources,
        cacheable: true,
        estimatedTokens: fullTokens,
        qualified: true,
      };
    }
  }

  // Excerpt mode: construct weighted query terms.
  const primaryTok = tokenizeText(query.primary);
  if (query.path === 'answer' && isLogistics(query.primary)) return emptyResult();
  const topicTok = query.topic ? tokenizeText(query.topic) : null;
  const keywords = query.keywords?.length ? prepareKeywords(query.keywords, index) : null;
  const elliptical = !keywords && query.path === 'answer' && previousTurnFor(query.primary, query.secondary) !== undefined;

  // The secondary field contains options for Screen/Tests, but unrelated
  // meeting history must not supply a second hit or change the ranking.
  const secondaryTok = query.secondary && !keywords && (query.path !== 'answer' || elliptical)
    ? tokenizeText(query.secondary) : null;
  const termMap = new Map<string, QueryTermEntry>();
  const addTerm = (term: string, weight: number, source: QueryTermEntry['source'], similarity = 1) => {
    const existing = termMap.get(term);
    if (!existing || weight > existing.weight) {
      termMap.set(term, { term, weight, source, similarity });
    }
  };

  for (const term of Object.keys(primaryTok.tf)) {
    addTerm(term, keywords ? 0.75 : 2.5, 'primary');
  }
  for (const { stems } of keywords ?? []) {
    for (const term of stems) addTerm(term, 2, 'keyword');
  }
  if (secondaryTok) {
    const secWeight = elliptical ? 1.8 : 0.65;
    for (const term of Object.keys(secondaryTok.tf)) {
      addTerm(term, secWeight, 'secondary');
    }
  }
  if (topicTok) {
    for (const term of Object.keys(topicTok.tf)) {
      addTerm(term, 0.25, 'topic');
    }
  }

  // Cap direct query terms to MAX_QUERY_TERMS (highest weight + IDF first).
  const nChunks = index.chunks.length;
  const directTerms = [...termMap.values()]
    .sort((a, b) => {
      const idfA = idf(nChunks, index.df.get(a.term) ?? 0);
      const idfB = idf(nChunks, index.df.get(b.term) ?? 0);
      return b.weight * idfB - a.weight * idfA || a.term.localeCompare(b.term);
    })
    .slice(0, MAX_QUERY_TERMS);

  // ASR / OCR fuzzy fallback only for primary (or elliptical secondary) terms absent from vocab.
  const queryTerms: QueryTermEntry[] = [...directTerms];
  const fuzzyAdded = new Set<string>(directTerms.map((t) => t.term));
  for (const entry of directTerms) {
    if (entry.source !== 'primary' && !(elliptical && entry.source === 'secondary')) continue;
    if (index.df.has(entry.term)) continue;
    for (const hit of expandFuzzyTerms(index, entry.term)) {
      if (fuzzyAdded.has(hit.target)) continue;
      fuzzyAdded.add(hit.target);
      queryTerms.push({
        term: hit.target,
        weight: entry.weight * 0.55 * hit.similarity,
        source: 'fuzzy',
        similarity: hit.similarity,
      });
    }
  }

  // Sparsity is local to a candidate. Two stems elsewhere in the collection
  // say nothing about whether this passage needs translated evidence.
  const primary = Object.keys(tokenizeText(expansionText(query.primary)).tf).slice(0, MAX_QUERY_TERMS);
  const aliases = keywords ? [] : expandQuery(primary, { sparse: true, direct: Object.keys(primaryTok.tf) }).filter(({ term }) => index.df.has(term));

  const primaryExactTerms = new Set<string>([
    ...primaryTok.exactTerms,
    ...(elliptical && secondaryTok ? secondaryTok.exactTerms : []),
  ]);
  const primaryCodeIds = new Set<string>([
    ...primaryTok.codeIdentifiers,
    ...(elliptical && secondaryTok ? secondaryTok.codeIdentifiers : []),
  ]);

  const rareChunkCap = Math.max(1, Math.floor(nChunks * 0.1));
  const codeRareChunkCap = Math.max(1, Math.floor(nChunks * 0.2));

  interface ScoredCandidate {
    pos: number;
    chunk: IndexedChunk;
    score: number;
    qualified: boolean;
  }

  const scored: ScoredCandidate[] = [];

  for (let pos = 0; pos < nChunks; pos++) {
    const chunk = index.chunks[pos]!;
    const b = chunk.docKind === 'code' ? BM25_B_CODE : BM25_B_PROSE;
    const lenNorm = 1 - b + b * (chunk.tokenLen / Math.max(1, index.avgChunkLen));

    let score = 0;
    let primaryDirectHits = 0;
    let matchedPrimary: string | undefined;
    let secondaryDirectHits = 0;
    let fuzzyHits = 0;

    for (const q of queryTerms) {
      const dfVal = index.df.get(q.term);
      if (!dfVal) continue;
      const termIdf = idf(nChunks, dfVal);
      const bodyFreq = chunk.tf[q.term] ?? 0;
      const titleFreq = chunk.titleTf[q.term] ?? 0;
      const headingFreq = chunk.headingTf[q.term] ?? 0;

      if (bodyFreq === 0 && titleFreq === 0 && headingFreq === 0) continue;

      if (bodyFreq > 0) {
        score += q.weight * termIdf * ((bodyFreq * (BM25_K1 + 1)) / (bodyFreq + BM25_K1 * lenNorm));
      }
      if (titleFreq > 0) {
        score += q.weight * termIdf * TITLE_BOOST;
      }
      if (headingFreq > 0) {
        score += q.weight * termIdf * HEADING_BOOST;
      }

      if (q.source === 'primary') {
        primaryDirectHits++;
        matchedPrimary = q.term;
      } else if (q.source === 'secondary') {
        secondaryDirectHits++;
      } else if (q.source === 'fuzzy') {
        fuzzyHits++;
      }
    }

    // Exact unstemmed term & code-identifier boost + rare-identifier qualification check.
    let hasExactRareIdentifier = false;
    for (const exact of primaryExactTerms) {
      if (!chunk.exactTerms.has(exact)) continue;
      const isCodeId = primaryCodeIds.has(exact);
      const exDf = index.exactDf.get(exact) ?? nChunks;
      score += (isCodeId ? EXACT_ID_BOOST * 1.4 : EXACT_ID_BOOST) * idf(nChunks, exDf);

      if (isCodeId && exact.length >= 3 && exDf <= codeRareChunkCap) {
        hasExactRareIdentifier = true;
      } else if (exact.length >= 5 && exDf <= rareChunkCap) {
        hasExactRareIdentifier = true;
      }
    }

    const expansion = primaryDirectHits >= 2
      ? { score: 0, qualified: false }
      : matchExpansions(aliases, chunk, matchedPrimary);
    score += expansion.score;

    if (score <= 0) continue;

    // Relevance gate:
    // >= 2 distinct meaningful matches (with >= 1 direct match in primary, or in secondary for elliptical follow-ups),
    // OR 1 exact rare identifier / distinctive rare term (<=10% of chunks, min 1),
    // OR glossary expansion match on sparse primary queries.
    // Fuzzy-only hits rank ONLY and never qualify. Topic alone or options alone never qualify.
    const totalMeaningful = primaryDirectHits + secondaryDirectHits + (primaryDirectHits > 0 ? fuzzyHits : 0);
    const hasPrimarySignal = primaryDirectHits >= 1 || (elliptical && secondaryDirectHits >= 1);
    const qualified = keywords ? qualifiesByKeywords(chunk, keywords, index) :
      (hasPrimarySignal && totalMeaningful >= 2) ||
      hasExactRareIdentifier ||
      expansion.qualified;

    scored.push({ pos, chunk, score, qualified });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      a.chunk.docOrder - b.chunk.docOrder ||
      a.chunk.index - b.chunk.index,
  );

  const toRetrieved = (entry: ScoredCandidate, isNeighbor = false): RetrievedChunk => ({
    chunkId: entry.chunk.id,
    docId: entry.chunk.docId,
    docTitle: entry.chunk.docTitle,
    docKind: entry.chunk.docKind,
    chunkIndex: entry.chunk.index,
    ...(entry.chunk.heading ? { heading: entry.chunk.heading } : {}),
    ...(entry.chunk.location ? { location: entry.chunk.location } : {}),
    text: entry.chunk.text,
    score: entry.score,
    approxTokens: entry.chunk.approxTokens,
    ...(isNeighbor ? { isNeighbor: true } : {}),
  });

  const ranked = scored.slice(0, 20).map((s) => toRetrieved(s));
  const qualifiedCandidates = scored.filter((s) => s.qualified);

  if (qualifiedCandidates.length === 0) {
    // On no match: send NO excerpts; send tiny <document_index> only when asking about user's own lab/project/code.
    if (!query.compact && isOwnWorkQuery(query.primary)) {
      const manifest = buildManifest(index);
      const manifestTotal = measureEnvelopeTotal('excerpts', [], manifest);
      if (manifestTotal <= budgetTokens) {
        return { ...emptyResult(manifest), estimatedTokens: manifestTotal, ranked };
      }
    }
    return { ...emptyResult(), ranked };
  }

  // Reserve room for manifest in excerpt mode (skipped on tiny/compact budgets or when tight).
  let manifest: RetrievalManifestEntry[] | undefined =
    !query.compact && budgetTokens >= 600 ? buildManifest(index) : undefined;
  if (manifest && measureEnvelopeTotal('excerpts', [], manifest) > budgetTokens * 0.4) {
    manifest = undefined;
  }

  const defaultMaxChunks = query.compact ? 2 : query.mode === 'think' ? 6 : 4;
  const maxChunks = query.maxChunks ?? defaultMaxChunks;

  const selectedPositions = new Set<number>();
  const selectedEntries: Array<{ pos: number; chunk: IndexedChunk; text: string; score: number; isNeighbor: boolean }> = [];

  const toReadingDocs = (entries: typeof selectedEntries): ContextDoc[] =>
    [...entries]
      .sort((a, b) => a.chunk.docOrder - b.chunk.docOrder || a.chunk.index - b.chunk.index)
      .map((entry, idx) => ({
        index: idx + 1,
        title: entry.chunk.docTitle,
        kind: entry.chunk.docKind,
        ...(entry.chunk.location ? { location: entry.chunk.location } : {}),
        ...(entry.chunk.heading ? { heading: entry.chunk.heading } : {}),
        text: entry.text,
      }));

  // Query terms used to center a compact window around the best matching line/sentence on tight budgets (300-400 tok).
  const windowMatchTerms = new Set<string>([
    ...directTerms.filter((t) => t.source === (keywords ? 'keyword' : 'primary')).map((t) => t.term),
    ...(keywords ? [] : primaryTok.exactTerms),
    ...aliases.map((a) => a.term),
  ]);

  const buildCompactWindow = (
    chunk: IndexedChunk,
    existing: typeof selectedEntries,
    activeManifest: RetrievalManifestEntry[] | undefined,
  ): { text: string; tokens: number } | null => {
    const units =
      chunk.docKind === 'code'
        ? (chunk.text.match(/[^\n]*\n|[^\n]+$/g) ?? [chunk.text])
        : splitIntoSentenceSpans(chunk.text);
    if (units.length === 0) return null;

    let bestIdx = 0;
    let bestHits = -1;
    for (let i = 0; i < units.length; i++) {
      const tok = tokenizeText(units[i]!);
      let hits = 0;
      for (const term of Object.keys(tok.tf)) {
        if (windowMatchTerms.has(term)) hits++;
      }
      for (const exact of tok.exactTerms) {
        if (windowMatchTerms.has(exact)) hits += 2;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestIdx = i;
      }
    }

    const measureWith = (text: string) =>
      measureEnvelopeTotal(
        'excerpts',
        toReadingDocs([...existing, { pos: -1, chunk, text, score: 0, isNeighbor: false }]),
        activeManifest,
      );

    let lo = bestIdx;
    let hi = bestIdx;
    const formatSpan = (start: number, end: number) => {
      const body = units.slice(start, end + 1).join('').trim();
      const prefix = start > 0 ? '… ' : '';
      const suffix = end < units.length - 1 ? ' …' : '';
      return `${prefix}${body}${suffix}`;
    };

    let bestText = formatSpan(lo, hi);
    let bestTokens = measureWith(bestText);

    if (bestTokens > budgetTokens) {
      const single = units[bestIdx]!.trim();
      const lower = single.toLowerCase();
      let anchor = 0;
      for (const term of windowMatchTerms) {
        const at = lower.indexOf(term);
        if (at >= 0) {
          anchor = at;
          break;
        }
      }
      let lowChars = 32;
      let highChars = single.length;
      let fitted: { text: string; tokens: number } | null = null;
      while (lowChars <= highChars) {
        const mid = Math.floor((lowChars + highChars) / 2);
        const start = Math.max(0, Math.min(single.length - mid, anchor - Math.floor(mid / 3)));
        const slice = single.slice(start, start + mid).trim();
        const candidate = `${start > 0 ? '…' : ''}${slice}${start + mid < single.length ? '…' : ''}`;
        const toks = measureWith(candidate);
        if (toks <= budgetTokens) {
          fitted = { text: candidate, tokens: toks };
          lowChars = mid + 1;
        } else {
          highChars = mid - 1;
        }
      }
      return fitted;
    }

    while (lo > 0 || hi < units.length - 1) {
      let grew = false;
      if (hi < units.length - 1) {
        const candidate = formatSpan(lo, hi + 1);
        const toks = measureWith(candidate);
        if (toks <= budgetTokens) {
          hi++;
          bestText = candidate;
          bestTokens = toks;
          grew = true;
        }
      }
      if (lo > 0) {
        const candidate = formatSpan(lo - 1, hi);
        const toks = measureWith(candidate);
        if (toks <= budgetTokens) {
          lo--;
          bestText = candidate;
          bestTokens = toks;
          grew = true;
        }
      }
      if (!grew) break;
    }

    return { text: bestText, tokens: bestTokens };
  };

  let finalTokens = measureEnvelopeTotal('excerpts', [], manifest);

  const tryAdd = (entry: ScoredCandidate, isNeighbor = false): boolean => {
    // Page separators remain in the full document but carry no excerpt evidence.
    if (selectedPositions.has(entry.pos) || !entry.chunk.text.trim()) return false;
    // Deduplicate near-identical excerpts across documents.
    for (const picked of selectedEntries) {
      if (picked.chunk.docId !== entry.chunk.docId && jaccardTf(picked.chunk.tf, entry.chunk.tf) > 0.85) {
        return false;
      }
    }
    const candidateEntries = [
      ...selectedEntries,
      { pos: entry.pos, chunk: entry.chunk, text: entry.chunk.text, score: entry.score, isNeighbor },
    ];
    let candidateTokens = measureEnvelopeTotal('excerpts', toReadingDocs(candidateEntries), manifest);
    // If manifest pushes the very first chunk over budget, drop manifest so the top chunk still fits.
    if (candidateTokens > budgetTokens && selectedEntries.length === 0 && manifest) {
      const withoutManifest = measureEnvelopeTotal('excerpts', toReadingDocs(candidateEntries), undefined);
      if (withoutManifest <= budgetTokens) {
        manifest = undefined;
        candidateTokens = withoutManifest;
      }
    }
    if (candidateTokens <= budgetTokens) {
      selectedPositions.add(entry.pos);
      selectedEntries.push({ pos: entry.pos, chunk: entry.chunk, text: entry.chunk.text, score: entry.score, isNeighbor });
      finalTokens = candidateTokens;
      return true;
    }

    // Compact window fallback: when a production-sized chunk cannot fit as-is into a tight budget
    // (e.g. 400-tok Chrome AI or 300-tok compact Screen/Tests), pack a bounded sentence/line window
    // centered on the qualified hit and re-measure.
    if (!isNeighbor && (selectedEntries.length === 0 || (query.compact && budgetTokens - finalTokens >= 90))) {
      const activeManifest = selectedEntries.length === 0 ? undefined : manifest;
      const windowed = buildCompactWindow(entry.chunk, selectedEntries, activeManifest);
      if (windowed && windowed.tokens <= budgetTokens) {
        if (selectedEntries.length === 0) manifest = undefined;
        selectedPositions.add(entry.pos);
        selectedEntries.push({ pos: entry.pos, chunk: entry.chunk, text: windowed.text, score: entry.score, isNeighbor });
        finalTokens = windowed.tokens;
        return true;
      }
    }
    return false;
  };

  // Pick top qualified hits up to maxChunks.
  const topQualified = qualifiedCandidates.slice(0, maxChunks * 3);
  for (const cand of topQualified) {
    if (selectedEntries.length >= maxChunks) break;
    tryAdd(cand);
  }

  // Favor complementary report + code pair when both exist in qualifiedCandidates.
  if (selectedEntries.length >= 2 && selectedEntries.length < maxChunks) {
    const hasCode = selectedEntries.some((e) => e.chunk.docKind === 'code');
    const hasProse = selectedEntries.some((e) => e.chunk.docKind !== 'code');
    if (hasCode !== hasProse) {
      const complement = qualifiedCandidates.find(
        (c) => !selectedPositions.has(c.pos) && (c.chunk.docKind === 'code') !== hasCode,
      );
      if (complement) tryAdd(complement);
    }
  }

  // Neighbor expansion for top-2 hits when budget has >= 20% headroom (non-compact).
  if (!query.compact && selectedEntries.length > 0 && finalTokens <= budgetTokens * 0.8) {
    const seeds = selectedEntries.slice(0, 2);
    for (const seed of seeds) {
      if (selectedEntries.length >= maxChunks + 2) break;
      for (const offset of [-1, 1]) {
        const neighborPos = seed.pos + offset;
        const neighbor = index.chunks[neighborPos];
        if (!neighbor || neighbor.docId !== seed.chunk.docId) continue;
        if (Math.abs(neighbor.index - seed.chunk.index) !== 1) continue;
        tryAdd({ pos: neighborPos, chunk: neighbor, score: seed.score * 0.75, qualified: true }, true);
      }
    }
  }

  if (selectedEntries.length === 0) {
    return { ...emptyResult(), ranked };
  }

  // Score-ordered chunks for retrieval diagnostics/eval.
  const scoreOrdered = [...selectedEntries]
    .sort((a, b) => b.score - a.score || a.chunk.docOrder - b.chunk.docOrder || a.chunk.index - b.chunk.index)
    .map((e) => ({
      ...toRetrieved({ pos: e.pos, chunk: e.chunk, score: e.score, qualified: true }, e.isNeighbor),
      text: e.text,
    }));

  const docs = toReadingDocs(selectedEntries);
  const sources: string[] = [];
  for (const doc of docs) {
    if (!sources.includes(doc.title)) sources.push(doc.title);
  }

  return {
    mode: 'excerpts',
    chunks: scoreOrdered,
    ranked,
    docs,
    sources,
    ...(manifest?.length ? { manifest } : {}),
    cacheable: false,
    estimatedTokens: finalTokens,
    qualified: true,
  };
}
