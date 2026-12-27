export const EMBEDDING_MODEL = 'nomic-embed-text';
export const COLLECTION = 'rag_academic_docs';

export function assertIndexModel(metadata) {
  if (metadata?.embedding_model && metadata.embedding_model !== EMBEDDING_MODEL) {
    throw new Error(`Index model mismatch: expected ${EMBEDDING_MODEL}`);
  }
}

export async function embed(text) {
  const url = new URL(process.env.OLLAMA_URL || 'http://localhost:11434/api/embeddings');
  if (!['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('OLLAMA_URL must use a local Ollama service');
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: EMBEDDING_MODEL, prompt: text }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Ollama embedding failed: ${response.status}`);
  const values = (await response.json()).embedding;
  if (!Array.isArray(values) || values.length !== 768) throw new Error('Ollama returned an incompatible embedding');
  return values;
}

/**
 * Reciprocal Rank Fusion (RRF) across multiple retrieval result lists
 * ({ documents, metadatas }). Deduplicates by id, source_page, or content prefix.
 */
export function reciprocalRankFusion(rankedLists, { k = 60, topK = 5 } = {}) {
  const fused = new Map();

  for (const list of rankedLists || []) {
    const docs = list?.documents || [];
    const metas = list?.metadatas || [];
    for (let rank = 0; rank < docs.length; rank++) {
      const doc = docs[rank];
      if (!doc) continue;
      const meta = metas[rank] || {};
      const key = meta.id || meta.source_page || String(doc).slice(0, 140);
      const rrfDelta = 1 / (k + rank + 1);

      if (fused.has(key)) {
        fused.get(key).score += rrfDelta;
      } else {
        fused.set(key, { document: doc, metadata: meta, score: rrfDelta });
      }
    }
  }

  const sorted = [...fused.values()].sort((a, b) => b.score - a.score).slice(0, topK);
  return {
    documents: sorted.map((item) => item.document),
    metadatas: sorted.map((item) => item.metadata),
    scores: sorted.map((item) => Number(item.score.toFixed(6))),
  };
}
