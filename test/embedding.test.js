import test from 'node:test';
import assert from 'node:assert/strict';
import { assertIndexModel, EMBEDDING_MODEL } from '../embedding.js';

test('vector index must declare the same model as live queries', () => {
  assert.doesNotThrow(() => assertIndexModel({ embedding_model: EMBEDDING_MODEL }));
  assert.throws(() => assertIndexModel({ embedding_model: 'gemini-embedding-001' }), /mismatch/);
  assert.doesNotThrow(() => assertIndexModel(undefined)); // legacy collection has no model metadata
});
