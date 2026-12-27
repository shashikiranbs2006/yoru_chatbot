import test from 'node:test';
import assert from 'node:assert/strict';
import { runRawAgent } from '../agent.js';
import { createToolExecutor } from '../tools.js';

const chunks = [
  { id: 'c1', source: 'os_pdf__page_0001.json', content: 'Quantum time = 4 ms. Processes: P1=10ms, P2=6ms.' },
  { id: 'c2', source: 'os_pdf__page_0002.json', content: 'Average waiting time = (waiting_p1 + waiting_p2) / 2.' },
];

const resolveSource = (page) =>
  page === 'os_pdf__page_0001.json'
    ? { label: 'os.pdf', drive_link: 'https://drive.google.com/file/d/123', page: 1 }
    : null;

function makeMockLLM(responses) {
  let idx = 0;
  return {
    calls: [],
    chat: {
      completions: {
        create: async (payload) => {
          const resp = responses[idx++] || responses[responses.length - 1];
          return resp(payload);
        },
      },
    },
  };
}

test('runRawAgent executes multi-step tool chain and resolves citations', async () => {
  const toolExecutor = createToolExecutor({ chunks, resolveSource, allowWeb: false });
  const llm = makeMockLLM([
    () => ({
      usage: { prompt_tokens: 100, completion_tokens: 30 },
      choices: [{
        message: {
          content: '',
          tool_calls: [{ id: 'tc1', function: { name: 'search_notes', arguments: JSON.stringify({ query: 'quantum time processes' }) } }],
        },
      }],
    }),
    () => ({
      usage: { prompt_tokens: 150, completion_tokens: 25 },
      choices: [{
        message: {
          content: '',
          tool_calls: [{ id: 'tc2', function: { name: 'calculator', arguments: JSON.stringify({ expression: '(10 + 6) / 2' }) } }],
        },
      }],
    }),
    () => ({
      usage: { prompt_tokens: 180, completion_tokens: 40 },
      choices: [{
        message: { content: 'The average burst time is 8 ms based on os.pdf page 1.' },
      }],
    }),
  ]);

  const result = await runRawAgent({
    question: 'Compute average burst time from OS notes',
    llmClient: llm,
    model: 'mock-model',
    toolExecutor,
    resolveSource,
    allowWeb: false,
  });

  assert.equal(result.answer.includes('8 ms'), true);
  assert.equal(result.agent_trace.length, 2);
  assert.equal(result.agent_trace[0].tool, 'search_notes');
  assert.equal(result.agent_trace[1].tool, 'calculator');
  assert.equal(result.sources.length, 1);
  assert.equal(result.sources[0].page, 1);
  assert.equal(result.metrics.total_tokens, 525);
});

test('runRawAgent recovers from malformed tool JSON arguments', async () => {
  const toolExecutor = createToolExecutor({ chunks, resolveSource, allowWeb: false });
  const seenToolMessages = [];
  const llm = makeMockLLM([
    () => ({
      choices: [{
        message: {
          tool_calls: [{ id: 'bad1', function: { name: 'calculator', arguments: '{not valid json' } }],
        },
      }],
    }),
    (payload) => {
      seenToolMessages.push(...payload.messages.filter((m) => m.role === 'tool'));
      return { choices: [{ message: { content: 'Recovered cleanly after fixing arguments.' } }] };
    },
  ]);

  const result = await runRawAgent({
    question: 'Calculate 2+2',
    llmClient: llm,
    model: 'mock-model',
    toolExecutor,
    resolveSource,
  });

  assert.equal(result.agent_trace[0].ok, false);
  assert.match(seenToolMessages[0].content, /Tool execution failed/i);
  assert.equal(result.answer, 'Recovered cleanly after fixing arguments.');
});

test('runRawAgent stops cleanly at maxSteps and synthesizes final answer', async () => {
  const toolExecutor = createToolExecutor({ chunks, resolveSource, allowWeb: false });
  const llm = makeMockLLM([
    () => ({
      choices: [{
        message: {
          tool_calls: [{ id: 't1', function: { name: 'calculator', arguments: '{"expression":"1+1"}' } }],
        },
      }],
    }),
    () => ({
      choices: [{
        message: {
          tool_calls: [{ id: 't2', function: { name: 'calculator', arguments: '{"expression":"2+2"}' } }],
        },
      }],
    }),
    () => ({
      choices: [{ message: { content: 'Synthesized final answer at step limit.' } }],
    }),
  ]);

  const result = await runRawAgent({
    question: 'Loop test',
    llmClient: llm,
    model: 'mock-model',
    toolExecutor,
    resolveSource,
    maxSteps: 2,
  });

  assert.equal(result.metrics.steps, 2);
  assert.equal(result.answer, 'Synthesized final answer at step limit.');
});
