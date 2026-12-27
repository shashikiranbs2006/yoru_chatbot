import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import dotenv from 'dotenv';
import OpenAI from 'openai';
import { keywordSearch } from '../keyword_search.js';
import { createSourceResolver } from '../source_resolver.js';
import { createToolExecutor } from '../tools.js';
import { runRawAgent } from '../agent.js';

dotenv.config();

const chunks = JSON.parse(fs.readFileSync(new URL('../stage2_chunks/chunks.json', import.meta.url), 'utf8'));
const fileIndex = JSON.parse(fs.readFileSync(new URL('../file_index.json', import.meta.url), 'utf8'));
const resolveSource = createSourceResolver(fileIndex);

const questions = fs
  .readFileSync(new URL('./questions.jsonl', import.meta.url), 'utf8')
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const isLive = process.argv.includes('--live') && Boolean(process.env.GROQ_API_KEY);
const listModels = process.argv.includes('--list-models') && Boolean(process.env.GROQ_API_KEY);
const modelArg = process.argv.find((a) => a.startsWith('--model='))?.split('=')[1];
const modelsArg = process.argv.find((a) => a.startsWith('--models='))?.split('=')[1];
const idArg = process.argv.find((a) => a.startsWith('--id='))?.split('=')[1];
const limitArg = Number(process.argv.find((a) => a.startsWith('--limit='))?.split('=')[1] || 0);
const delayMs = Number(process.argv.find((a) => a.startsWith('--delay='))?.split('=')[1] || 6000);
const redoZero = process.argv.includes('--redo-zero');
const MODEL_POOL = (modelsArg ? modelsArg.split(',').map((s) => s.trim()).filter(Boolean) : [modelArg || process.env.GROQ_MODEL || 'qwen/qwen3.8-27b']);
let activeModelIdx = 0;
let MODEL = MODEL_POOL[0];
const groq = (isLive || listModels)
  ? new OpenAI({ apiKey: process.env.GROQ_API_KEY, baseURL: 'https://api.groq.com/openai/v1' })
  : null;

if (listModels) {
  const models = await groq.models.list();
  console.log('Available Groq models:', models.data.map((m) => m.id).sort().join('\n'));
  process.exit(0);
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]);
}

function parseRetryWaitMs(message) {
  const msg = String(message || '');
  const minSec = /try again in\s+(\d+)m(\d+(?:\.\d+)?)s/i.exec(msg);
  if (minSec) {
    return Math.min(20 * 60 * 1000, (Number(minSec[1]) * 60 + Number(minSec[2]) + 3) * 1000);
  }
  const secOnly = /try again in\s+(\d+(?:\.\d+)?)s/i.exec(msg);
  if (secOnly) {
    return Math.min(20 * 60 * 1000, (Number(secOnly[1]) + 3) * 1000);
  }
  return 15000;
}

async function judgeFaithfulness(question, answer, evidence) {
  if (!groq || !evidence) return null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const resp = await groq.chat.completions.create({
        model: MODEL,
        temperature: 0,
        max_tokens: 16,
        messages: [
          {
            role: 'system',
            content: 'Score faithfulness of the answer to the evidence from 1 (unsupported/hallucinated) to 5 (fully grounded). Reply with ONLY a single integer 1-5.',
          },
          {
            role: 'user',
            content: `Question: ${question}\nEvidence: ${evidence.slice(0, 2500)}\nAnswer: ${answer}`,
          },
        ],
      });
      const score = parseInt(resp?.choices?.[0]?.message?.content?.trim() || '', 10);
      return Number.isInteger(score) && score >= 1 && score <= 5 ? score : null;
    } catch (err) {
      if (err?.status === 429 && attempt === 1) {
        await new Promise((r) => setTimeout(r, parseRetryWaitMs(err.message)));
        continue;
      }
      return null;
    }
  }
  return null;
}

async function runRetrievalEval() {
  const results = [];
  const latencies = [];
  let inScope = 0;
  let hits = 0;
  let citations = 0;
  let outOfScope = 0;
  let abstentions = 0;

  for (const item of questions) {
    const t0 = performance.now();
    const res = keywordSearch(item.question, chunks, 5);
    const ms = Math.round(performance.now() - t0);
    latencies.push(ms);

    const matched = item.expected_source
      ? res.metadatas.some((m) => String(m.source_page || '').includes(item.expected_source))
      : false;
    const hasCitation = res.metadatas.some((m) => Boolean(resolveSource(m.source_page)));
    const abstained = res.documents.length === 0;

    if (item.expected_source) {
      inScope += 1;
      hits += Number(matched);
      citations += Number(hasCitation);
    } else {
      outOfScope += 1;
      abstentions += Number(abstained);
    }

    results.push({
      id: item.id,
      type: item.type,
      hit: item.expected_source ? matched : null,
      abstained: item.expected_source ? null : abstained,
      latency_ms: ms,
      top_sources: res.metadatas.map((m) => m.source_page),
    });
  }

  fs.writeFileSync(
    new URL('./results_retrieval.jsonl', import.meta.url),
    results.map((r) => JSON.stringify(r)).join('\n') + '\n',
  );

  return {
    mode: 'retrieval_offline',
    cases: questions.length,
    hitAt5: `${hits}/${inScope}`,
    citationCoverageAt5: `${citations}/${inScope}`,
    abstention: `${abstentions}/${outOfScope}`,
    latencyMsP50: percentile(latencies, 0.5),
    latencyMsP95: percentile(latencies, 0.95),
  };
}

async function runLiveEval() {
  const toolExecutor = createToolExecutor({ chunks, fileIndex, resolveSource, allowWeb: false });
  const resultsPath = new URL('./results_agent.jsonl', import.meta.url);
  const existingById = new Map();
  if (fs.existsSync(resultsPath)) {
    for (const line of fs.readFileSync(resultsPath, 'utf8').split(/\r?\n/).filter(Boolean)) {
      try {
        const parsed = JSON.parse(line);
        const qMeta = questions.find((q) => q.id === parsed?.id);
        const isZeroSourceInScope = redoZero && qMeta?.expected_source && (!parsed?.sources || parsed.sources.length === 0);
        if (parsed?.id && !parsed.error && !isZeroSourceInScope) existingById.set(parsed.id, parsed);
      } catch {}
    }
  }

  let targetQuestions = idArg ? questions.filter((q) => q.id === idArg) : questions.filter((q) => !existingById.has(q.id));
  if (limitArg > 0) targetQuestions = targetQuestions.slice(0, limitArg);

  const latencies = [];
  const faithfulnessScores = [];
  let inScope = 0;
  let citationHits = 0;
  let outOfScope = 0;
  let abstentions = 0;
  let totalCost = 0;
  let totalSteps = 0;

  console.log(`\nRunning live agent eval on ${targetQuestions.length} item(s) using model "${MODEL}" (${existingById.size} already saved, ${delayMs}ms break between items)...`);
  for (let idx = 0; idx < targetQuestions.length; idx++) {
    const item = targetQuestions[idx];
    let out;
    for (let attempt = 1; attempt <= 6; attempt++) {
      try {
        out = await runRawAgent({
          question: item.question,
          llmClient: groq,
          model: MODEL,
          toolExecutor,
          resolveSource,
          allowWeb: false,
          maxSteps: 6,
        });
        break;
      } catch (err) {
        const isRpd = /requests per day/i.test(err?.message || '');
        if (isRpd && MODEL_POOL.length > 1) {
          activeModelIdx = (activeModelIdx + 1) % MODEL_POOL.length;
          MODEL = MODEL_POOL[activeModelIdx];
          console.warn(`[${idx + 1}/${targetQuestions.length}] ${item.id} hit RPD limit -> rotating to model "${MODEL}"...`);
          if (activeModelIdx !== 0) {
            await new Promise((r) => setTimeout(r, 3000));
            continue;
          }
        }
        if ((err?.status === 429 || err?.status === 413) && attempt < 6) {
          const waitMs = parseRetryWaitMs(err.message);
          console.warn(`[${idx + 1}/${targetQuestions.length}] ${item.id} rate-limited (${err.status}), waiting ${Math.round(waitMs / 1000)}s (attempt ${attempt}/6)...`);
          await new Promise((r) => setTimeout(r, waitMs));
          continue;
        }
        console.error(`[${idx + 1}/${targetQuestions.length}] ${item.id} ERROR: ${err.message}`);
        out = null;
        break;
      }
    }
    if (!out) continue;

    const faith = item.expected_source
      ? await judgeFaithfulness(item.question, out.answer, out.sources.map((s) => `${s.label} p.${s.page}`).join(', '))
      : null;

    console.log(`[${idx + 1}/${targetQuestions.length}] ${item.id} (${item.type}) -> steps=${out.metrics.steps}, sources=${out.sources.length}, faith=${faith ?? 'n/a'}, ${out.metrics.duration_ms}ms`);

    existingById.set(item.id, {
      id: item.id,
      type: item.type,
      question: item.question,
      answer: out.answer,
      sources: out.sources,
      faithfulness: faith,
      metrics: out.metrics,
      agent_trace: out.agent_trace,
    });

    // Save incrementally after each question
    const snapshot = questions.map((q) => existingById.get(q.id)).filter(Boolean);
    fs.writeFileSync(resultsPath, snapshot.map((r) => JSON.stringify(r)).join('\n') + '\n');

    // Break between questions to stay within Groq free-tier TPM/OTPM limits
    if (idx < targetQuestions.length - 1 && delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  const merged = questions.map((q) => existingById.get(q.id)).filter(Boolean);
  for (const r of merged) {
    latencies.push(r.metrics.duration_ms);
    totalCost += r.metrics.estimated_cost_usd;
    totalSteps += r.metrics.steps;
    const normalizedAns = String(r.answer || '').replace(/[\u2018\u2019]/g, "'");
    const item = questions.find((q) => q.id === r.id);
    if (item?.expected_source) {
      inScope += 1;
      citationHits += Number(r.sources.length > 0);
    } else {
      outOfScope += 1;
      abstentions += Number(
        r.sources.length === 0 &&
          /not in|don't have|cannot|can't|do not have|outside|no matching|no relevant|do not contain|not contain|not covered|not found/i.test(normalizedAns),
      );
    }
    if (r.faithfulness !== null && r.faithfulness !== undefined) faithfulnessScores.push(r.faithfulness);
  }

  fs.writeFileSync(resultsPath, merged.map((r) => JSON.stringify(r)).join('\n') + '\n');

  const avgFaith = faithfulnessScores.length
    ? Number((faithfulnessScores.reduce((a, b) => a + b, 0) / faithfulnessScores.length).toFixed(2))
    : null;

  return {
    mode: 'live_agent',
    cases: merged.length,
    citationPrecisionInScope: `${citationHits}/${inScope}`,
    abstention: `${abstentions}/${outOfScope}`,
    avgFaithfulness: avgFaith,
    avgSteps: Number((totalSteps / (merged.length || 1)).toFixed(2)),
    totalCostUsd: Number(totalCost.toFixed(5)),
    latencyMsP50: percentile(latencies, 0.5),
    latencyMsP95: percentile(latencies, 0.95),
  };
}

const retrievalSummary = await runRetrievalEval();
console.log('RETRIEVAL_EVAL:', JSON.stringify(retrievalSummary, null, 2));

if (isLive) {
  const liveSummary = await runLiveEval();
  console.log('LIVE_AGENT_EVAL:', JSON.stringify(liveSummary, null, 2));
} else {
  console.log('Live LLM eval skipped (pass --live with GROQ_API_KEY set to run full end-to-end LLM comparison).');
}
