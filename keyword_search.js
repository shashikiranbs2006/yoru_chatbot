export function keywordSearch(query, chunks, topK = 5) {
  const stopWords = new Set(['what', 'is', 'the', 'a', 'an', 'and', 'or', 'in', 'of', 'to', 'for', 'with', 'on', 'at', 'by', 'from', 'how', 'why', 'can', 'explain', 'describe', 'give', 'notes', 'tell', 'me', 'about']);
  const terms = [...new Set((query.toLowerCase().match(/[a-z0-9]+/g) || []).filter((word) => word.length > 2 && !stopWords.has(word)))];
  if (!terms.length || !chunks.length) return { documents: [], metadatas: [] };

  const docs = chunks.map((chunk) => {
    const words = (chunk.content.toLowerCase().match(/[a-z0-9]+/g) || []);
    const counts = new Map();
    for (const word of words) if (terms.includes(word)) counts.set(word, (counts.get(word) || 0) + 1);
    return { chunk, counts, length: words.length };
  });
  const averageLength = docs.reduce((total, doc) => total + doc.length, 0) / docs.length || 1;
  const frequencies = new Map(terms.map((term) => [term, docs.filter((doc) => doc.counts.has(term)).length]));
  const scored = docs.map((doc) => ({
    chunk: doc.chunk,
    matches: doc.counts.size,
    score: terms.reduce((total, term) => {
      const count = doc.counts.get(term) || 0;
      const idf = Math.log(1 + (docs.length - frequencies.get(term) + 0.5) / (frequencies.get(term) + 0.5));
      return total + idf * count * 2.2 / (count + 1.2 * (0.25 + 0.75 * doc.length / averageLength));
    }, 0),
  })).filter((item) => item.matches >= Math.min(2, terms.length));
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, topK);
  return {
    documents: top.map(({ chunk }) => chunk.content),
    metadatas: top.map(({ chunk }) => ({ source_page: chunk.source || '', id: chunk.id || '' })),
  };
}
