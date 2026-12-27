import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateMathExpression,
  isSafeExternalUrl,
  getToolSchemas,
  createToolExecutor,
} from '../tools.js';

const sampleChunks = [
  { id: 'doc1_c0', source: 'os_notes_pdf__page_0001.json', content: 'Process states: new, ready, running.' },
  { id: 'doc1_c1', source: 'os_notes_pdf__page_0002.json', content: 'Deadlock requires mutual exclusion and circular wait.' },
  { id: 'doc1_c2', source: 'os_notes_pdf__page_0003.json', content: 'Banker algorithm checks safe sequence.' },
  { id: 'doc2_c0', source: 'os_question_bank_pdf__page_0001.json', content: 'Q1: Explain deadlock conditions (10 marks).' },
];

const sampleFileIndex = {
  'SEM 3/OS/os_notes.pdf': 'https://drive.google.com/file/d/os123',
  'SEM 3/OS/os_question_bank.pdf': 'https://drive.google.com/file/d/qb123',
  'BAD/http_only.pdf': 'http://example.com/insecure.pdf',
};

const mockResolve = (sourcePage) => {
  if (sourcePage === 'os_notes_pdf__page_0002.json') {
    return { label: 'os_notes.pdf', drive_link: 'https://drive.google.com/file/d/os123', page: 2 };
  }
  return null;
};

test('calculator evaluates valid math and rejects code injection', () => {
  assert.equal(evaluateMathExpression('(10 + 5) * 2^3 / 4'), 30);
  assert.equal(evaluateMathExpression('sqrt(144) + 5!'), 132);
  assert.throws(() => evaluateMathExpression('process.exit(1)'), /Unsupported|Unknown|Invalid number/);
  assert.throws(() => evaluateMathExpression('require("fs")'), /Unsupported|Unknown/);
  assert.throws(() => evaluateMathExpression('10 / 0'), /Division by zero/);
});

test('isSafeExternalUrl blocks http, localhost, and private IPs', () => {
  assert.equal(isSafeExternalUrl('https://en.wikipedia.org/wiki/Deadlock'), true);
  assert.equal(isSafeExternalUrl('http://en.wikipedia.org/wiki/Deadlock'), false);
  assert.equal(isSafeExternalUrl('https://localhost:3000/secret'), false);
  assert.equal(isSafeExternalUrl('https://127.0.0.1/admin'), false);
  assert.equal(isSafeExternalUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeExternalUrl('https://192.168.1.1/'), false);
});

test('read_adjacent_chunks returns neighboring chunks within same document', async () => {
  const { executeTool } = createToolExecutor({ chunks: sampleChunks, fileIndex: sampleFileIndex, resolveSource: mockResolve });
  const res = await executeTool('read_adjacent_chunks', { chunk_id: 'doc1_c1', window: 1 });
  assert.equal(res.results.length, 3);
  assert.equal(res.results[1].is_target, true);
});

test('resolve_source_links verifies real pages and rejects fabricated ones', async () => {
  const { executeTool } = createToolExecutor({ chunks: sampleChunks, fileIndex: sampleFileIndex, resolveSource: mockResolve });
  const res = await executeTool('resolve_source_links', {
    source_pages: ['os_notes_pdf__page_0002.json', 'fake_pdf__page_99.json'],
  });
  assert.equal(res.resolved.length, 1);
  assert.deepEqual(res.rejected, ['fake_pdf__page_99.json']);
});

test('web tools are gated by allowWeb and handle mock responses safely', async () => {
  assert.equal(getToolSchemas({ allowWeb: false }).length, 6);
  assert.equal(getToolSchemas({ allowWeb: true }).length, 8);

  const disabledExec = createToolExecutor({ chunks: sampleChunks, allowWeb: false });
  const blocked = await disabledExec.executeTool('web_search', { query: 'deadlock' });
  assert.match(blocked.error, /disabled/i);

  const mockFetch = async (url) => {
    if (url.includes('wikipedia.org')) {
      return {
        ok: true,
        json: async () => ['deadlock', ['Deadlock'], ['A deadlock is a state...'], ['https://en.wikipedia.org/wiki/Deadlock']],
      };
    }
    if (url.includes('commons.wikimedia.org')) {
      return {
        ok: true,
        json: async () => ({
          query: {
            pages: {
              1: {
                title: 'File:Deadlock_diagram.svg',
                imageinfo: [{
                  mime: 'image/svg+xml',
                  url: 'https://upload.wikimedia.org/deadlock.svg',
                  thumburl: 'https://upload.wikimedia.org/thumb/deadlock.png',
                  descriptionurl: 'https://commons.wikimedia.org/wiki/File:Deadlock_diagram.svg',
                  extmetadata: { Artist: { value: 'Wikimedia Author' } },
                }],
              },
            },
          },
        }),
      };
    }
    throw new Error('Unexpected URL');
  };

  const webExec = createToolExecutor({ chunks: sampleChunks, allowWeb: true, fetchFn: mockFetch });
  const webRes = await webExec.executeTool('web_search', { query: 'deadlock' });
  assert.equal(webRes.results[0].url, 'https://en.wikipedia.org/wiki/Deadlock');

  const imgRes = await webExec.executeTool('fetch_relevant_images', { query: 'deadlock diagram' });
  assert.equal(imgRes.images[0].thumbnail, 'https://upload.wikimedia.org/thumb/deadlock.png');
});
