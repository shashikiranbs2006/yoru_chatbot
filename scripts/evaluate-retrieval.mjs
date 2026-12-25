import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { keywordSearch } from '../keyword_search.js';
import { createSourceResolver } from '../source_resolver.js';

const chunks = JSON.parse(fs.readFileSync(new URL('../stage2_chunks/chunks.json', import.meta.url)));
const questions = JSON.parse(fs.readFileSync(new URL('../data/eval_questions.json', import.meta.url)));
const fileIndex = JSON.parse(fs.readFileSync(new URL('../file_index.json', import.meta.url)));
const resolveSource = createSourceResolver(fileIndex);
let hits = 0;
let citations = 0;
let abstentions = 0;
const times = [];

for (const { question, source } of questions) {
  const start = performance.now();
  const result = keywordSearch(question, chunks, 5);
  times.push(performance.now() - start);
  const found = result.metadatas.some((metadata) => metadata.source_page.includes(source || '\0'));
  if (source) {
    hits += Number(found);
    citations += Number(result.metadatas.some((metadata) => resolveSource(metadata.source_page)));
  } else {
    abstentions += Number(result.documents.length === 0);
  }
  console.log(`${source ? (found ? 'HIT ' : 'MISS') : (result.documents.length ? 'FALSE POSITIVE' : 'ABSTAIN')} ${question}`);
}

const inScope = questions.filter((item) => item.source).length;
const outOfScope = questions.length - inScope;
times.sort((a, b) => a - b);
console.log(JSON.stringify({
  cases: questions.length,
  hitAt5: `${hits}/${inScope}`,
  citationCoverageAt5: `${citations}/${inScope}`,
  abstention: `${abstentions}/${outOfScope}`,
  latencyMsP50: Math.round(times[Math.floor(times.length * 0.5)]),
  latencyMsP95: Math.round(times[Math.ceil(times.length * 0.95) - 1]),
}, null, 2));
