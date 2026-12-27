const STOP_WORDS = new Set([
  'what', 'is', 'the', 'a', 'an', 'and', 'or', 'in', 'of', 'to', 'for', 'with',
  'on', 'at', 'by', 'from', 'how', 'why', 'can', 'explain', 'describe', 'give',
  'notes', 'tell', 'me', 'about', 'are', 'was', 'were', 'does', 'do', 'did',
]);

function tokenize(text) {
  return String(text || '').toLowerCase().match(/[a-z0-9]+/g) || [];
}

/**
 * BM25-style keyword search with exact-phrase bigram boosting, filename/source
 * boosting, and optional subjectFilter for agentic retrieval.
 */
export function keywordSearch(query, chunks, topK = 5, options = {}) {
  const queryLower = String(query || '').toLowerCase();
  const terms = [...new Set(tokenize(queryLower).filter((word) => word.length > 2 && !STOP_WORDS.has(word)))];
  if (!terms.length || !Array.isArray(chunks) || !chunks.length) {
    return { documents: [], metadatas: [], scores: [] };
  }

  const rawFilter = options?.subjectFilter ? String(options.subjectFilter).toLowerCase().trim() : '';
  const filterTokens = rawFilter
    ? tokenize(rawFilter.replace(/\.pdf$/i, '')).filter((t) => !['1st', '2nd', '3rd', '4th', 'year', 'sem', 'notes', 'pdf'].includes(t))
    : [];
  const candidateChunks = filterTokens.length
    ? chunks.filter((c) => {
        const hay = `${c.source || ''} ${c.id || ''}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
        return filterTokens.every((t) => hay.includes(t));
      })
    : chunks;

  if (!candidateChunks.length) {
    return { documents: [], metadatas: [], scores: [] };
  }

  // Build ordered bigrams from meaningful query terms for phrase boosting
  const orderedTerms = tokenize(queryLower).filter((word) => word.length > 2 && !STOP_WORDS.has(word));
  const bigrams = [];
  for (let i = 0; i < orderedTerms.length - 1; i++) {
    bigrams.push(`${orderedTerms[i]} ${orderedTerms[i + 1]}`);
  }

  const termSet = new Set(terms);
  const docs = candidateChunks.map((chunk) => {
    const contentLower = String(chunk.content || '').toLowerCase();
    const words = tokenize(contentLower);
    const counts = new Map();
    for (const word of words) {
      if (termSet.has(word)) counts.set(word, (counts.get(word) || 0) + 1);
    }
    const sourceLower = String(chunk.source || '').toLowerCase();
    return { chunk, contentLower, sourceLower, counts, length: words.length };
  });

  const averageLength = docs.reduce((total, doc) => total + doc.length, 0) / docs.length || 1;
  const frequencies = new Map(terms.map((term) => [term, docs.filter((doc) => doc.counts.has(term)).length]));
  const minMatches = Math.min(2, terms.length);

  const scored = [];
  for (const doc of docs) {
    if (doc.counts.size < minMatches) continue;

    let score = 0;
    for (const term of terms) {
      const count = doc.counts.get(term) || 0;
      if (count === 0) continue;
      const df = frequencies.get(term) || 0;
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
      score += (idf * count * 2.2) / (count + 1.2 * (0.25 + (0.75 * doc.length) / averageLength));
    }

    // Exact bigram phrase boost
    if (bigrams.length > 0) {
      let bigramHits = 0;
      for (const bg of bigrams) {
        if (doc.contentLower.includes(bg)) bigramHits += 1;
      }
      if (bigramHits > 0) {
        score *= 1 + 0.2 * bigramHits;
      }
    }

    // Source filename boost when query terms match the document title/filename
    let sourceHits = 0;
    for (const term of terms) {
      if (doc.sourceLower.includes(term)) sourceHits += 1;
    }
    if (sourceHits > 0) {
      score += 0.25 * sourceHits;
    }

    scored.push({ chunk: doc.chunk, score });
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, topK);

  return {
    documents: top.map(({ chunk }) => chunk.content),
    metadatas: top.map(({ chunk }) => ({
      source_page: chunk.source || '',
      id: chunk.id || '',
    })),
    scores: top.map(({ score }) => Number(score.toFixed(4))),
  };
}
