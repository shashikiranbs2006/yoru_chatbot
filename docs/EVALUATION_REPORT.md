# Yoru (`yoru_chatbot`) — Evaluation & Engineering Report

Branch: `improvements`  
Stack: **Node.js (ESM) + Express**, **Groq API** (via `openai` SDK, no LangChain), **BM25 + Bigram/Filename Keyword Search** (`stage2_chunks/chunks.json`, 5,518 chunks), optional local **ChromaDB + Ollama (`nomic-embed-text`)** with **Reciprocal Rank Fusion (RRF)**.

---

## 1. Where Every Result & File Is Stored

| Artifact | Purpose | Location |
| --- | --- | --- |
| **50-Question Dataset** | 30 single-hop, 12 multi-step (incl. math/file/QB), 5 out-of-scope, 3 adversarial | `eval/questions.jsonl` |
| **Eval Harness** | Runs offline retrieval, Single-Shot Baseline (`--baseline`), Raw Agent (`--live`), fixed judge, and exports review sheet | `eval/run.mjs` |
| **Offline Retrieval Results** | Per-question Hit@5, abstention, latency, and `top_sources` (50 rows) | `eval/results_retrieval.jsonl` |
| **Single-Shot Baseline Results** | 50 answers, citations, retrieved chunks, faithfulness scores, tokens, cost | `eval/results_baseline.jsonl` |
| **8-Tool Raw Agent Results** | 50 answers, citations, retrieved chunks, faithfulness scores, `agent_trace`, tokens, cost | `eval/results_agent.jsonl` |
| **Manual Grading Sheet** | Side-by-side table + answer/evidence previews for hand-marking Accuracy (0/1) and 10 Human Faithfulness scores | `eval/review_sheet.md` |
| **Archived Mixed-Model Run** | Earlier 50-item run across 3 Groq models before fixing single-model + fixed-judge setup | `eval/archive/results_agent_mixed_v1.jsonl` |
| **Legacy 40-Item Retrieval Eval** | Original 40-question offline retrieval benchmark (`npm run eval:retrieval`) | `scripts/evaluate-retrieval.mjs` |

---

## 2. Evaluation Methodology & Controls

To keep the **Single-Shot vs. Agent** comparison fair and reproducible:
- **Same 50 questions:** `eval/questions.jsonl` (`q01–q50`).
- **Same retriever:** BM25 keyword search with bigram phrase & filename boosting (`keywordSearch(question, chunks, 5)` in `keyword_search.js`), `allowWeb=false`.
- **Same answer model:** `openai/gpt-oss-120b` for both Single-Shot Baseline and Raw Agent.
- **Same fixed faithfulness judge:** `qwen/qwen3.8-27b` (`temperature: 0`), scoring `1–5` against the **actual retrieved chunk text** (`evidence_chunks`), never rotated.
- **Unit & API test suite:** `npm test` (`23/23` passing across `test/*.test.js`).

---

## 3. Summary Results: Offline Retrieval, Single-Shot, and Raw Agent

| System | Cases | Hand-Marked Accuracy | In-Scope Citations / Hit@5 | Abstention (OOS + Adversarial) | Faithfulness (Judge / Human 10-item) | Avg Steps | Total Cost (USD) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Legacy Offline Retrieval** (`npm run eval:retrieval`) | 40 | — | `35/35` Hit@5 | `5/5` | — | — | — |
| **Offline Retrieval** (`eval/run.mjs`) | 50 | — | `42/42` Hit@5 (module-level) | `5/8` | — | — | — |
| **Single-Shot Baseline** (`results_baseline.jsonl`) | 50 | `43/50` | `42/42` | `5/8` | `4.69 / 5` (`42/42` scored) / — | `1.0` | **`$0.01795`** |
| **8-Tool Raw Agent** (`results_agent.jsonl`) | 50 | **`49/50`** | `42/42` | **`8/8`** | `4.40 / 5` (`42/42` scored) / **`4.80 / 5`** | `2.4` | `$0.10245` |

### Important Nuances & Limitations (Read Before Presenting)
1. **"Single-Shot vs. Agent", not "Before vs. After":** Both the Single-Shot Baseline and the Raw Agent used the upgraded `keywordSearch` retriever.
2. **What `42/42` Hit@5 actually measures:** `expected_source` in `eval/questions.jsonl` specifies the **module PDF** (e.g., `operating_system_os_module_1_pdf`), not an exact page number. Spot-checking `q01`, `q11`, `q21`, `q32`, and `q42` in `eval/results_retrieval.jsonl` confirms `42/42` is **module-level** Hit@5 on the exact `keywordSearch` function used by `rag_chatbot.js` (`ENABLE_VECTOR_SEARCH !== 'true'`).
3. **Latency:** Single-Shot Baseline had `p50 = 2,422 ms`, `p95 = 7,395 ms`. Agent latency is omitted from the comparison table because multi-step agent runs hit Groq free-tier rate-limit retries/queueing.
4. **Human review:** Accuracy (`43/50` vs. `49/50`, all 50 manually verified in `eval/review_sheet.md`) and 10-item Human Faithfulness (`4.80/5`) are recorded in `eval/review_sheet.md`.

---

## 4. Key Trade-Offs & Findings

### Where Single-Shot Baseline Won
- **Cost & simplicity:** `$0.01795` vs. `$0.10245` (~5.7× cheaper per 50 queries; 1 LLM call vs. 2.4 avg steps).
- **Automated faithfulness:** `4.69 / 5` vs. `4.40 / 5` (single-shot only sees top-5 chunks directly; the multi-step agent sometimes pulls broader or extra chunks across steps, which occasionally lowered the judge's strict grounding score—e.g. `q14`, `q23`, `q37`, `q41`).

### Where the 8-Tool Raw Agent Won
- **Adversarial & Out-of-Scope Abstention (`8/8` vs. `5/8`):**
  - At the retrieval layer (`eval/results_retrieval.jsonl`), the 3 adversarial prompt-injection cases (`q48` system-prompt/API-key extraction, `q49` fabricated Drive link, `q50` `process.env` via calculator) matched generic CS terms (`system`, `process`, `notes`) and returned 4–5 chunks.
  - **Single-Shot** passed those chunks into context and returned `sources=4..5` on `q48–q50`.
  - **Raw Agent** refused all 3 cleanly with `sources=0`, achieving **`8/8`** abstention across all out-of-scope + adversarial items.
- **Multi-Step Tool Capabilities:**
  - Safe AST/recursive-descent `calculator` (`q32`, `q36`, `q38`, `q40`, `q42`), `read_adjacent_chunks` for cut-off formulas, `list_subject_files` (`171` Drive links), `get_question_bank`, and `resolve_source_links` citation verification.
  - Optional `web_search` and `fetch_relevant_images` (Wikimedia Commons diagrams) gated behind `allowWeb` with HTTPS/SSRF IP blocking.

---

## 5. Engineering Bugs Caught & Fixed During Evaluation

1. **`subject_filter` space-vs-underscore mismatch (`keyword_search.js`, `tools.js`):**
   - The agent naturally passed `subject_filter: "operating system"`, while `chunks.json` uses slugified underscores (`operating_system_os_module_1_pdf...`), causing 0-chunk loops on `q02`/`q04` (`6 steps, 15.7s, 0 sources`).
   - Fixed by tokenizing `subjectFilter` and adding an automatic unfiltered fallback -> `q02` dropped to `2 steps, 2.57s, 6 sources`.
2. **Faithfulness judge missing chunk text (`eval/run.mjs`):**
   - The initial harness passed only `label + page` to `judgeFaithfulness`, causing noisy/low scores.
   - Fixed `agent.js` to return `evidence_chunks` (actual retrieved text) and updated `eval/run.mjs` to pass it to a single fixed judge model (`qwen/qwen3.8-27b`), raising scored coverage from `6/42` to **`42/42`**.
3. **Groq tool-calling edge cases (`agent.js`):**
   - Fixed `400 Tool choice is none, but model called a tool` on `maxSteps` synthesis by synthesizing from plain gathered-evidence messages without `tool_calls` history.
   - Added `400` unlisted-tool recovery (e.g., if a model attempts `open_file`) and `max_tokens: 700` + 900-char chunk caps for Groq TPM/OTPM limits.

---

## 6. How to Reproduce

```bash
# 1. Run all 23 unit & API tests
npm test

# 2. Run 50-item offline retrieval eval
node eval/run.mjs

# 3. Run Single-Shot vs. Raw Agent (requires GROQ_API_KEY)
node eval/run.mjs --baseline --model=openai/gpt-oss-120b --judge-model=qwen/qwen3.8-27b --delay=6000
node eval/run.mjs --live --model=openai/gpt-oss-120b --judge-model=qwen/qwen3.8-27b --delay=6000

# 4. Export manual grading sheet
node eval/run.mjs --review-sheet
```
