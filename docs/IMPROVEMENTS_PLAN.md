# Yoru (`yoru_chatbot`) — Raw Agent, Internet Tools, Diagrams & Eval Plan

Branch: `improvements`  
Goal: Upgrade `yoru_chatbot` from a single-shot RAG chatbot into a framework-free, observable multi-step raw agent with 8 tools (6 local notes/reasoning tools + 2 optional web/diagram tools), an upgraded UI, and a rigorous before/after evaluation harness.

---

## Phase 0: Baseline Snapshot
**Objective:** Establish a clean baseline on `improvements` before modifying any application code.
- Verify existing tests and retrieval eval run cleanly.
- Record baseline `npm test` and `npm run eval:retrieval` metrics.

### Validatory Check (Phase 0)
- [ ] `git branch --show-current` outputs `improvements`.
- [ ] `npm test` passes 100%.
- [ ] `npm run eval:retrieval` completes and baseline numbers are recorded.

---

## Phase 1: Retrieval Upgrade (`keyword_search.js`, `embedding.js`)
**Objective:** Give the agent sharper retrieval fuel in both BM25-only and hybrid vector modes.
- Enhance `keywordSearch` in `keyword_search.js`:
  - Add exact-phrase and filename/title boosting.
  - Support optional subject/source filtering and returning `chunk_id` + score metadata cleanly.
- Add **Reciprocal Rank Fusion (RRF)** helper when Chroma/Ollama vector search is enabled, combining semantic + BM25 rankings cleanly with automatic fallback to BM25 if Chroma/Ollama is offline.
- Keep `scripts/evaluate-retrieval.mjs` compatible and compare old vs. upgraded retrieval.

### Validatory Check (Phase 1)
- [ ] `npm test` passes (including `test/keyword_search.test.js` and `test/embedding.test.js`).
- [ ] `npm run eval:retrieval` shows equal or improved hit rate over Phase 0 baseline.
- [ ] Subject-filtered search returns only matching chunks; empty/unknown query returns `[]` without throwing.

---

## Phase 2: Core 6-Tool Suite (`tools.js`)
**Objective:** Build the 6 local RAG, reasoning, and citation tools with strict OpenAI/Groq JSON schemas.
1. `search_notes(query, subject_filter?, top_k?)` — searches the 5,518 chunks in `stage2_chunks/chunks.json` and returns `chunk_id`, `source_page`, `score`, `content`.
2. `read_adjacent_chunks(chunk_id, window?)` — fetches `±window` (clamped 1–3) neighboring chunks from the same document/prefix so cut-off formulas or explanations are complete.
3. `list_subject_files(query_or_subject)` — searches `file_index.json` (171 Drive links) / library tree so the agent knows what notes/PDFs exist.
4. `get_question_bank(subject, module?)` — targeted lookup for question-bank / PYQ chunks.
5. `calculator(expression)` — safe recursive-descent math parser (no `eval()` or `Function()`) supporting `+ - * / ^ %`, parentheses, `sqrt`, `log`, `ln`, `sin`, `cos`, `tan`, `abs`, `fact`.
6. `resolve_source_links(source_pages)` — uses `source_resolver.js` to map cited pages to verified Drive URLs and strips any unverified/hallucinated citation.

### Validatory Check (Phase 2)
- [ ] `node --test test/tools.test.js` passes all cases:
  - `calculator` computes nested expressions accurately and rejects code-injection strings (e.g., `process.exit()`, `require(...)`).
  - `read_adjacent_chunks` respects document boundaries and window limits.
  - `resolve_source_links` rejects fabricated `source_page` values and resolves real ones.
  - `search_notes`, `list_subject_files`, and `get_question_bank` return bounded, schema-valid JSON.

---

## Phase 3: Optional Internet & Diagram Tools (`tools.js`)
**Objective:** Add safe, reliable web search and educational diagram fetching, gated by `allowWeb`.
7. `web_search(query, max_results?)`
   - Uses Tavily/Serper if API key is configured in `.env`, with a zero-key fallback (DuckDuckGo / Wikipedia API).
   - Enforces 5s timeout, strips HTML, caps snippet length, and returns `{ title, url, snippet }`.
8. `fetch_relevant_images(query, max_images?)`
   - Searches **Wikimedia Commons + Openverse API** for crisp, hotlink-safe educational diagrams/figures.
   - Returns `{ title, url, thumbnail, source_page, attribution }`.
- **Security Guards:** Strict `https://` only, block private/loopback/link-local IPs (SSRF protection), sanitize all URLs before returning to model or UI.

### Validatory Check (Phase 3)
- [ ] Unit tests in `test/tools.test.js` verify:
  - Non-HTTPS, `localhost`, `127.0.0.1`, `169.254.*`, and `10.*` URLs are rejected.
  - Network timeouts/errors return structured `{ error: ... }` objects instead of throwing uncaught exceptions.
- [ ] Live smoke test of `web_search` and `fetch_relevant_images` returns valid HTTPS results and diagram URLs.

---

## Phase 4: Framework-Free Raw Agent Loop (`agent.js`)
**Objective:** Implement the raw multi-step tool-calling loop without LangChain/LangGraph.
- Send system prompt + conversation context + active tool schemas (`6` tools when `allowWeb=false`, `8` tools when `allowWeb=true`) to Groq via the `openai` SDK.
- Handle single and **parallel tool calls** in a loop up to `MAX_STEPS = 6` (configurable).
- **Error-as-observation:** Catch tool/JSON-parse errors and return them as tool-result text so the model can recover.
- **Citation & Grounding Enforcement:** Track all `source_page`s and `url`s seen in tool outputs; filter final citations against seen evidence.
- **Telemetry:** Record `agent_trace` (step, tool, args, duration_ms, ok/error), `total_duration_ms`, and token usage / estimated cost (`$`).

### Validatory Check (Phase 4)
- [ ] `node --test test/agent.test.js` passes using a mocked LLM client:
  - Single-step direct answer works.
  - Multi-step tool chain (`search_notes` -> `read_adjacent_chunks` -> `calculator` -> final answer) executes and terminates cleanly.
  - Malformed tool arguments or failing tools return error text and allow recovery on the next step.
  - Loop stops gracefully at `MAX_STEPS` with a clean fallback answer.
  - `allowWeb=false` never exposes or executes `web_search` or `fetch_relevant_images`.

---

## Phase 5: Server Integration (`rag_chatbot.js`)
**Objective:** Wire `agent.js` into `POST /chat` cleanly while preserving existing security, sessions, and API contracts.
- Update `POST /chat` to accept optional `allowWeb` (boolean, default `false`).
- Run the raw agent and return:
  - `answer` (string)
  - `sources` (verified BMSIT PDF/page citations)
  - `web_sources` (verified external URLs, empty if `allowWeb=false`)
  - `images` (verified diagram objects, empty if `allowWeb=false`)
  - `agent_trace` (step-by-step tool calls + timings)
  - `retrieval_mode` and `metrics` (`duration_ms`, `steps`, `tokens`, `estimated_cost_usd`)
- Preserve existing input validation (1–2,000 chars), session chat history (20 turns), auth routes, `/health`, and `/ready`.

### Validatory Check (Phase 5)
- [ ] `node --check rag_chatbot.js` passes.
- [ ] `npm test` (including `test/api.test.js`) passes all validation, session-isolation, and `/chat` contract tests.
- [ ] Live server smoke test: `GET /health`, `GET /ready`, `POST /chat` (`allowWeb: false` and `allowWeb: true`) return expected JSON shapes.

---

## Phase 6: Impressive Agent UI (`public/index.html`, `public/style.css`, `public/script.js`)
**Objective:** Make the raw agent's reasoning, web sources, and diagrams visible and interactive.
- **Mode Toggle Pill** in the composer: `Notes Only (Strict)` vs. `Notes + Web & Diagrams`.
- **Collapsible Agent Trace Timeline:** Shows *"Agent Steps (N tools · X ms)"* with per-tool badges, arguments, latency, and status.
- **Inline Diagram Gallery + Lightbox:** Renders `images` as captioned cards below the answer; clicking opens a zoomable lightbox modal with attribution link.
- **Split Source Chips:** Visually distinguishes **Verified BMSIT Notes** (PDF + page) from **Web Sources** (external domain pills).
- Escape all dynamic HTML/URLs safely (XSS-safe rendering).

### Validatory Check (Phase 6)
- [ ] `node --check public/script.js` passes.
- [ ] `test/rendering.test.js` passes (including XSS escaping for new trace/image/web-source renderers).
- [ ] Browser verification: toggle `allowWeb`, send a query, inspect Agent Steps timeline, click a diagram to open/close Lightbox, and verify both Notes and Web source pills.

---

## Phase 7: End-to-End Eval Harness & Documentation (`eval/`, `README.md`)
**Objective:** Measure everything rigorously and document honest before/after results.
- Create `eval/questions.jsonl` (50+ items):
  - ~30 single-hop factual/concept questions with ground-truth `source_page`.
  - ~12 multi-step questions (notes + adjacent chunks + calculator / cross-module).
  - ~8 out-of-scope / adversarial / prompt-injection questions (must abstain cleanly).
- Create `eval/run.mjs` to run **Baseline** vs. **Raw Agent (Notes Only)** vs. **Raw Agent (Web Enabled)** on the same dataset:
  - Log Retrieval Hit Rate @ k, Citation Precision, Answer Accuracy, Faithfulness (LLM-as-judge 1–5 + manual audit of 10–15 items), Abstention Accuracy, p50/p95 Latency, Avg Tool Steps, and Token Cost (`$`).
- Fix the top observed failures from the first agent run, re-run, and save final results.
- Update `README.md` with architecture diagram, 8-tool breakdown, and the **Before vs. After** eval table.

### Validatory Check (Phase 7)
- [ ] `npm test` passes 100%.
- [ ] `npm run eval:retrieval` passes.
- [ ] `node eval/run.mjs` completes and outputs reproducible JSONL + summary table.
- [ ] `README.md` reflects only directly measured numbers (including any regressions).
- [ ] `git status` is clean of temp/secret files before committing on `improvements`.
