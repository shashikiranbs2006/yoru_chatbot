import test from 'node:test';
import assert from 'node:assert/strict';
import { createSourceResolver } from '../source_resolver.js';

test('resolves an exact PDF and page without guessing a different file', () => {
  const resolve = createSourceResolver({
    'FIRST YEAR/NOTES/1ST YEAR_1ST SEM_CLOUD COMPUTING_MODULE-2.pdf': 'https://example.org/note.pdf',
    'FIRST YEAR/NOTES/1ST YEAR_1ST SEM_CLOUD COMPUTING_MODULE-3.pdf': 'https://example.org/other.pdf',
  });
  assert.deepEqual(resolve('1st_year_1st_sem_cloud_computing_module_2_pdf__page_0004.json'), {
    label: '1ST YEAR_1ST SEM_CLOUD COMPUTING_MODULE-2.pdf',
    drive_link: 'https://example.org/note.pdf',
    page: 4,
  });
  assert.equal(resolve('unrelated_pdf__page_0004.json'), null);
});

test('ambiguous filenames are not linked', () => {
  const resolve = createSourceResolver({
    'a/notes.pdf': 'https://example.org/a',
    'b/notes.pdf': 'https://example.org/b',
  });
  assert.equal(resolve('notes_pdf__page_1.json'), null);
});

test('unsafe source URLs are not returned to the browser', () => {
  const resolve = createSourceResolver({ 'notes.pdf': 'javascript:alert(1)' });
  assert.equal(resolve('notes_pdf__page_1.json'), null);
});
