import test from 'node:test';
import assert from 'node:assert/strict';
import { keywordSearch } from '../keyword_search.js';

const chunks = [
  { id: 'a', source: 'os_pdf__page_1.json', content: 'Deadlock requires mutual exclusion and circular wait.' },
  { id: 'b', source: 'dsa_pdf__page_2.json', content: 'A stack uses last in first out ordering.' },
];

test('keyword search returns the supporting chunk and source', () => {
  const result = keywordSearch('explain deadlock circular wait', chunks, 1);
  assert.equal(result.metadatas[0].id, 'a');
  assert.equal(result.metadatas[0].source_page, 'os_pdf__page_1.json');
});

test('out-of-scope questions have no retrieved context', () => {
  assert.deepEqual(keywordSearch('photosynthesis chlorophyll', chunks).documents, []);
  assert.deepEqual(keywordSearch('photosynthesis chlorophyll', [{ id: 'partial', content: 'Photosynthesis uses solar energy.', source: 'a' }]).documents, []);
});

test('a rare matching topic outranks repeated generic words', () => {
  const corpus = [
    { id: 'generic', content: 'memory '.repeat(30), source: 'cloud_pdf__page_1.json' },
    { id: 'relevant', content: 'Virtual memory uses paging to map pages to frames.', source: 'os_pdf__page_2.json' },
    ...Array.from({ length: 8 }, (_, i) => ({ id: `other-${i}`, content: 'unrelated notes', source: `other_pdf__page_${i}.json` })),
  ];
  assert.equal(keywordSearch('virtual memory paging', corpus, 1).metadatas[0].id, 'relevant');
});

test('subjectFilter restricts results to matching source/id', () => {
  const filtered = keywordSearch('deadlock circular wait', chunks, 5, { subjectFilter: 'dsa' });
  assert.deepEqual(filtered.documents, []);
  const matched = keywordSearch('deadlock circular wait', chunks, 5, { subjectFilter: 'os_pdf' });
  assert.equal(matched.metadatas[0].id, 'a');
  const spaced = keywordSearch('deadlock circular wait', [{ id: 'x', source: 'operating_system_os_module_1_pdf__page_1.json', content: 'Deadlock circular wait' }], 5, { subjectFilter: 'operating system' });
  assert.equal(spaced.metadatas[0].id, 'x');
});

test('exact phrase match outranks scattered term matches', () => {
  const corpus = [
    { id: 'scattered', source: 'notes_1.json', content: 'Wait here for the circular buffer and also check deadlock later.' },
    { id: 'phrase', source: 'notes_2.json', content: 'Circular wait is one of the four necessary conditions for deadlock.' },
  ];
  assert.equal(keywordSearch('circular wait deadlock', corpus, 1).metadatas[0].id, 'phrase');
});
