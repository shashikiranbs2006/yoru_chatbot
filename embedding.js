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
