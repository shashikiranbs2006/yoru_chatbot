import { performance } from 'node:perf_hooks';

// Approximate blended Groq pricing per 1M tokens for telemetry estimates
const COST_PER_1M_INPUT_USD = 0.27;
const COST_PER_1M_OUTPUT_USD = 0.27;

function buildSystemPrompt(allowWeb) {
  const allowedTools = [
    'search_notes',
    'read_adjacent_chunks',
    'list_subject_files',
    'get_question_bank',
    'calculator',
    'resolve_source_links',
    ...(allowWeb ? ['web_search', 'fetch_relevant_images'] : []),
  ];
  return [
    'You are Yoru, an accurate academic AI assistant for BMSIT students.',
    `ONLY call tools from this exact list: ${allowedTools.join(', ')}. NEVER invent or call unlisted tools like open_file, read_file, or bash.`,
    'Follow these rules strictly:',
    '1. Always search local BMSIT course notes first using `search_notes`, `list_subject_files`, or `get_question_bank`.',
    '2. If a retrieved chunk cuts off mid-explanation or mid-formula, call `read_adjacent_chunks` to read neighboring pages.',
    '3. For any arithmetic, probability, scheduling, subnetting, or numerical calculation, always call `calculator`.',
    allowWeb
      ? '4. Web & Diagram tools are ENABLED. If local notes are insufficient, call `web_search`. When a visual diagram helps explain a concept (e.g., OS, networks, DSA, architecture), call `fetch_relevant_images`.'
      : '4. Web tools are DISABLED (Notes-Only mode). Do NOT invent external facts. If the notes do not contain the answer, state clearly that it is not in the provided notes.',
    '5. Never fabricate citations, filenames, page numbers, or URLs. Cite only sources observed in tool outputs.',
  ].join('\n');
}

function summarizeToolResult(toolName, result) {
  if (result?.error) return `Error: ${result.error}`;
  switch (toolName) {
    case 'search_notes':
      return `Found ${result?.results?.length || 0} note chunks (${result?.retrieval_mode || 'keyword'})`;
    case 'read_adjacent_chunks':
      return `Read ${result?.results?.length || 0} adjacent chunks`;
    case 'list_subject_files':
      return `Found ${result?.files?.length || 0} library files`;
    case 'get_question_bank':
      return `Found ${result?.files?.length || 0} QB files, ${result?.chunks?.length || 0} chunks`;
    case 'calculator':
      return `${result?.expression} = ${result?.result}`;
    case 'resolve_source_links':
      return `Verified ${result?.resolved?.length || 0} citations`;
    case 'web_search':
      return `Found ${result?.results?.length || 0} web results`;
    case 'fetch_relevant_images':
      return `Found ${result?.images?.length || 0} diagrams`;
    default:
      return 'Completed';
  }
}

export async function runRawAgent({
  question,
  history = [],
  llmClient,
  model,
  toolExecutor,
  resolveSource = () => null,
  allowWeb = false,
  maxSteps = 6,
}) {
  if (!llmClient) throw new Error('llmClient is required');
  if (!toolExecutor) throw new Error('toolExecutor is required');

  const overallStart = performance.now();
  const tools = toolExecutor.getToolSchemas();
  const messages = [
    { role: 'system', content: buildSystemPrompt(allowWeb) },
    ...history.slice(-6).map((m) => ({ role: m.role, content: String(m.content || '') })),
    { role: 'user', content: String(question || '') },
  ];

  const agentTrace = [];
  const seenSourcePages = new Set();
  const seenChunkTexts = new Map();
  const seenWebSources = new Map();
  const seenImages = new Map();
  let promptTokens = 0;
  let completionTokens = 0;
  let retrievalMode = 'keyword';
  let finalAnswer = '';

  for (let step = 1; step <= maxSteps; step++) {
    let resp;
    try {
      resp = await llmClient.chat.completions.create({
        model,
        messages,
        tools,
        tool_choice: 'auto',
        temperature: 0.2,
        max_tokens: 700,
      });
    } catch (err) {
      // Recover if model hallucinated an unlisted tool name (Groq 400 tool validation error)
      if (err?.status === 400 && /tool/i.test(err?.message || '') && step < maxSteps) {
        agentTrace.push({
          step,
          tool: 'tool_validation_recovery',
          args: {},
          duration_ms: 0,
          ok: false,
          summary: err.message.slice(0, 140),
        });
        messages.push({
          role: 'user',
          content: 'Reminder: ONLY use `search_notes`, `read_adjacent_chunks`, `list_subject_files`, `get_question_bank`, `calculator`, or `resolve_source_links`. Never call unlisted tools like open_file. Try again or answer directly.',
        });
        continue;
      }
      throw err;
    }

    promptTokens += resp?.usage?.prompt_tokens || 0;
    completionTokens += resp?.usage?.completion_tokens || 0;

    const msg = resp?.choices?.[0]?.message;
    if (!msg) break;

    const toolCalls = msg.tool_calls || [];
    if (toolCalls.length === 0) {
      finalAnswer = String(msg.content || '').trim();
      break;
    }

    messages.push({
      role: 'assistant',
      content: msg.content || '',
      tool_calls: toolCalls,
    });

    const executions = await Promise.all(
      toolCalls.map(async (tc) => {
        const toolName = tc?.function?.name || 'unknown';
        const t0 = performance.now();
        let parsedArgs = {};
        let result;

        try {
          parsedArgs = tc?.function?.arguments ? JSON.parse(tc.function.arguments) : {};
          result = await toolExecutor.executeTool(toolName, parsedArgs);
        } catch (err) {
          result = { error: `Tool execution failed: ${err.message}` };
        }

        const durationMs = Math.round(performance.now() - t0);
        agentTrace.push({
          step,
          tool: toolName,
          args: parsedArgs,
          duration_ms: durationMs,
          ok: !result?.error,
          summary: summarizeToolResult(toolName, result),
        });

        // Harvest verified evidence from tool outputs
        if (toolName === 'search_notes' && Array.isArray(result?.results)) {
          if (result.retrieval_mode) retrievalMode = result.retrieval_mode;
          for (const r of result.results) {
            if (r.source_page) seenSourcePages.add(r.source_page);
            if (r.content) seenChunkTexts.set(r.chunk_id || `${r.source_page}:${r.content.slice(0, 40)}`, `[${r.source_page || 'note'}] ${r.content}`);
          }
        } else if (toolName === 'read_adjacent_chunks' && Array.isArray(result?.results)) {
          for (const r of result.results) {
            if (r.source_page) seenSourcePages.add(r.source_page);
            if (r.content) seenChunkTexts.set(r.chunk_id || `${r.source_page}:${r.content.slice(0, 40)}`, `[${r.source_page || 'note'}] ${r.content}`);
          }
        } else if (toolName === 'get_question_bank' && Array.isArray(result?.chunks)) {
          for (const r of result.chunks) {
            if (r.source_page) seenSourcePages.add(r.source_page);
            if (r.content) seenChunkTexts.set(r.chunk_id || `${r.source_page}:${r.content.slice(0, 40)}`, `[${r.source_page || 'qb'}] ${r.content}`);
          }
        } else if (toolName === 'web_search' && Array.isArray(result?.results)) {
          for (const r of result.results) {
            if (r.url && !seenWebSources.has(r.url)) seenWebSources.set(r.url, r);
          }
        } else if (toolName === 'fetch_relevant_images' && Array.isArray(result?.images)) {
          for (const img of result.images) {
            if (img.url && !seenImages.has(img.url)) seenImages.set(img.url, img);
          }
        }

        return {
          role: 'tool',
          tool_call_id: tc.id,
          content: JSON.stringify(result),
        };
      }),
    );

    messages.push(...executions);

    // If we hit maxSteps, synthesize cleanly without tool_calls in history so Groq never rejects tool_choice=none
    if (step === maxSteps) {
      const gatheredEvidence = messages
        .filter((m) => m.role === 'tool')
        .map((m) => m.content)
        .join('\n')
        .slice(0, 6000);
      const synthesisMessages = [
        { role: 'system', content: 'Synthesize a clear, concise final answer using ONLY the gathered tool evidence below. Do not call any tools.' },
        { role: 'user', content: `Question: ${question}\n\nGathered Evidence:\n${gatheredEvidence}` },
      ];
      const finalResp = await llmClient.chat.completions.create({
        model,
        messages: synthesisMessages,
        temperature: 0.2,
        max_tokens: 700,
      });
      promptTokens += finalResp?.usage?.prompt_tokens || 0;
      completionTokens += finalResp?.usage?.completion_tokens || 0;
      finalAnswer = String(finalResp?.choices?.[0]?.message?.content || '').trim();
    }
  }

  // Resolve verified BMSIT PDF/page citations
  const verifiedSources = [];
  const seenResolvedKeys = new Set();
  for (const page of seenSourcePages) {
    const resolved = resolveSource(page);
    if (resolved) {
      const key = `${resolved.label}::${resolved.page}`;
      if (!seenResolvedKeys.has(key)) {
        seenResolvedKeys.add(key);
        verifiedSources.push(resolved);
      }
    }
  }

  const totalDurationMs = Math.round(performance.now() - overallStart);
  const estimatedCostUsd = Number(
    ((promptTokens * COST_PER_1M_INPUT_USD + completionTokens * COST_PER_1M_OUTPUT_USD) / 1_000_000).toFixed(6),
  );

  return {
    answer: finalAnswer || 'I could not find enough verified information to answer that.',
    sources: verifiedSources,
    web_sources: allowWeb ? [...seenWebSources.values()] : [],
    images: allowWeb ? [...seenImages.values()] : [],
    agent_trace: agentTrace,
    evidence_chunks: [...seenChunkTexts.values()],
    retrieval_mode: retrievalMode,
    metrics: {
      steps: agentTrace.length ? Math.max(...agentTrace.map((t) => t.step)) : 1,
      tool_calls: agentTrace.length,
      duration_ms: totalDurationMs,
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: promptTokens + completionTokens,
      estimated_cost_usd: estimatedCostUsd,
    },
  };
}
