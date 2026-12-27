import test from 'node:test';
import assert from 'node:assert/strict';
import { assertIndexModel, EMBEDDING_MODEL, reciprocalRankFusion } from '../embedding.js';

test('vector index must declare the same model as live queries', () => {
  assert.doesNotThrow(() => assertIndexModel({ embedding_model: EMBEDDING_MODEL }));
  assert.throws(() => assertIndexModel({ embedding_model: 'gemini-embedding-001' }), /mismatch/);
  assert.doesNotThrow(() => assertIndexModel(undefined)); // legacy collection has no model metadata
});

test('reciprocalRankFusion merges and deduplicates ranked lists', () => {
  const vectorList = {
    documents: ['doc A', 'doc B'],
    metadatas: [{ id: 'a', source_page: 'a.json' }, { id: 'b', source_page: 'b.json' }],
  };
  const keywordList = {
    documents: ['doc C', 'doc B'],
    metadatas: [{ id: 'c', source_page: 'c.json' }, { id: 'b', source_page: 'b.json' }],
  };
  const fused = reciprocalRankFusion([vectorList, keywordList], { topK: 3 });
  assert.equal(fused.metadatas[0].id, 'b'); // present in both lists
  assert.equal(fused.documents.length, 3);
});
