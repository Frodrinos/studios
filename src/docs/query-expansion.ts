import { academic } from './glossary/academic';
import { computing } from './glossary/computing';
import { mathematics } from './glossary/mathematics';
import { physics } from './glossary/physics';
import { systems } from './glossary/systems';
import { isStopWord, normalizeText, stemWord } from './tokenizer';

/** Translate collocations before stemming: a backup link is a channel,
 * but a link in a document is not. Keep direct BM25 terms untouched. */
export function expansionText(query: string): string {
  return query.toLowerCase()
    .replace(/\b(?:repeated|duplicate) (?:acks?|acknowledg(?:e)?ments?)\b/g, 'duplicate ack')
    .replace(/\b(?:backup|standby|redundant) links?\b/g, 'backup channel')
    .replace(/(?:запасн|резервн)\p{L}* л[иі]н[иі]\p{L}*/gu, 'backup channel')
    .replace(/(?:переглян|просмотр)\p{L}* (?:всю )?таблиц\p{L}*/gu, 'scan table')
    .replace(/\bheartbeats?\b/g, 'контрольное сообщение')
    .replace(/\b(?:failed|unsuccessful) (?:hostname|name) lookup\b/g, 'negative dns lookup')
    .replace(/\b(first|second|third) normalization(?: step)?\b/g, '$1 normal form')
    .replace(/\b(?:full|sequential) table scan\b/g, 'scan table')
    .replace(/\b(?:breadth|depth)[ -]first search\b/g, (phrase) => phrase.startsWith('breadth')
      ? 'breadth traversal' : 'depth traversal');
}

interface Expansion {
  term: string;
  weight: number;
  concept: string;
}

interface Concept {
  name: string;
  terms: Set<string>;
}

// Each row contains single-word aliases grouped by language (English | Russian | Ukrainian).
// The first English word names the concept. Distinct concepts can collapse to one stem.
function buildGlossary() {
  const index = new Map<string, Concept | null>();
  for (const section of [academic, computing, mathematics, physics, systems]) {
    for (const row of section.trim().split('\n')) {
      const aliases = row.split(/[ |]/);
      const concept: Concept = { name: aliases[0]!, terms: new Set() };
      for (const word of aliases) {
        const token = normalizeText(word);
        const term = stemWord(token);
        if (isStopWord(token) || isStopWord(term)) continue;
        concept.terms.add(term);
        if (!index.has(term)) index.set(term, concept);
        else if (index.get(term) !== concept) index.set(term, null);
      }
    }
  }
  return index;
}

let glossary: ReturnType<typeof buildGlossary> | undefined;

/** The concept that a stem names in any of the three languages, when it names exactly one. */
export function conceptOf(stem: string): string | undefined {
  return (glossary ??= buildGlossary()).get(stem)?.name;
}

const MAX_CONCEPTS = 6;
const MAX_ALIASES = 6;
// Absolute contribution per concept, below the primary weight (2.5) and the fuzzy fallback.
const WEIGHT = 0.4;

/** Expand only primary terms, never option, topic or generated terms. Outputs are BM25 stems. */
export function expandQuery(terms: readonly string[], opts: { sparse: boolean; direct?: string[] }): Expansion[] {
  if (!opts.sparse || !terms.length) return [];
  const index = glossary ??= buildGlossary();
  const original = new Set<string>();
  const concepts = new Set<Concept>();
  for (const word of terms) {
    // Keep compound identifiers intact. The retriever owns exact matching and code splitting.
    if (/[_\d]|\p{Ll}\p{Lu}/u.test(word)) continue;
    const token = normalizeText(word);
    if (isStopWord(token)) continue;
    // The retriever's direct terms have already been stemmed. Stemming twice can change them.
    const term = index.has(token) ? token : stemWord(token);
    original.add(term);
    const concept = index.get(term);
    if (concept && concepts.size < MAX_CONCEPTS) concepts.add(concept);
  }

  const direct = opts.direct ? new Set(opts.direct) : original;
  const expansions: Expansion[] = [];
  for (const concept of concepts) {
    let count = 0;
    for (const term of concept.terms) {
      if (direct.has(term) || index.get(term) !== concept) continue;
      expansions.push({ term, weight: WEIGHT, concept: concept.name });
      if (++count === MAX_ALIASES) break;
    }
  }
  return expansions;
}

interface ChunkTerms {
  tf: Record<string, number>;
  headingTf: Record<string, number>;
  titleTf: Record<string, number>;
}

/** Sparse candidates have at most one matching primary stem. Never count its synonyms as a second hit. */
export function matchExpansions(expansions: readonly Expansion[], chunk: ChunkTerms, matchedPrimary?: string) {
  const directConcept = matchedPrimary && glossary?.get(matchedPrimary)?.name;
  let matches: Set<string> | undefined;
  let score = 0;
  for (const { term, weight, concept } of expansions) {
    if (concept === directConcept) continue;
    const found = (chunk.tf[term] ?? 0) > 0 || (chunk.headingTf[term] ?? 0) > 0 || (chunk.titleTf[term] ?? 0) > 0;
    if (!found) continue;
    matches ??= new Set();
    if (matches.has(concept)) continue;
    matches.add(concept);
    score += weight;
  }
  return { score, qualified: (matches?.size ?? 0) >= (matchedPrimary ? 1 : 2) };
}
