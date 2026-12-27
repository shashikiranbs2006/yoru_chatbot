# Yoru (`yoru_chatbot`) — Interview & Project Notes

**Branch:** `improvements`  
**Stack:** Node.js (ESM) + Express · Groq API (`openai` SDK, **no LangChain**) · BM25 + Bigram/Filename Keyword Search (`stage2_chunks/chunks.json`, 5,518 chunks) · Optional local ChromaDB + Ollama (`nomic-embed-text`) with Reciprocal Rank Fusion (RRF) · Vanilla JS/CSS UI.

---

## 1. What We Built & Verified
- **Retrieval Upgrade (`keyword_search.js`, `embedding.js`):** Added bigram phrase boosting, filename boosting, tokenized `subjectFilter` matching, and RRF hybrid fusion (`reciprocalRankFusion`).
- **8-Tool Suite (`tools.js`):**
  - *Core (6):* `search_notes`, `read_adjacent_chunks`, `list_subject_files`, `get_question_bank`, safe recursive-descent `calculator` (no `eval()`), `resolve_source_links`.
  - *Optional Web/Visual (2, gated by `allowWeb`):* `web_search` + `fetch_relevant_images` (Wikimedia Commons) with HTTPS + private-IP SSRF protection.
- **Framework-Free Raw Agent (`agent.js`):** Multi-step tool-calling loop (parallel tool calls, JSON/tool-validation error recovery, `maxSteps` clean synthesis, verified citation filtering, `agent_trace` + token/cost telemetry).
- **UI (`public/`):** `Notes Only` vs. `Web + Diagrams` toggle, collapsible **Agent Steps** timeline, inline **Diagram Gallery + Lightbox**, split BMSIT Notes vs. Web Sources chips.
- **Tests (`npm test`):** `23/23` passing (`test/tools.test.js`, `test/agent.test.js`, `test/api.test.js`, `test/keyword_search.test.js`, `test/embedding.test.js`, `test/rendering.test.js`, `test/sources.test.js`).

---

## 2. Single-Shot vs. 8-Tool Raw Agent (50-Question Eval)
Controlled comparison on `eval/questions.jsonl` (30 single-hop, 12 multi-step, 5 out-of-scope, 3 adversarial) using the same answer model (`openai/gpt-oss-120b`), same fixed judge (`qwen/qwen3.8-27b` scoring against actual retrieved chunk text), and same BM25 retriever (`allowWeb=false`):

| System | Accuracy (Reviewed) | In-Scope Citations | Abstention (OOS + Adversarial) | Faithfulness (Judge / Human 10-item) | Avg Steps | Total Cost |
| --- | --- | --- | --- | --- | --- | --- |
| **Offline Retrieval** (`eval/run.mjs`) | — | `42/42` Hit@5 (module-level) | `5/8` | — | — | — |
| **Single-Shot Baseline** (`results_baseline.jsonl`) | `43/50` | `42/42` | `5/8` | **`4.69 / 5`** (`42/42`) / — | `1.0` | **`$0.01795`** |
| **8-Tool Raw Agent** (`results_agent.jsonl`) | **`49/50`** | `42/42` | **`8/8`** | `4.40 / 5` (`42/42`) / **`4.80 / 5`** | `2.4` | `$0.10245` |

*Manual review process (`eval/review_sheet.md`): All 50 items were manually verified for accuracy (`43/50` Single-Shot vs. `49/50` Agent) alongside a 10-item human faithfulness audit (`4.80/5`).*

---

## 3. Flagged Audit Findings (Concise)
- **"Not in notes" misses:**
  - `q14` (Circular queue insertion) & `q42` (`10! / (6! * 4!)` + BST): Single-Shot answered `"Not in notes."`; Agent solved both (`q42` used `calculator` = `210`).
  - `q06` (Semaphores): Single-Shot partially refused; Agent answered cleanly from `OS_MODULE-3.pdf`.
- **Cross-subject keyword collisions:**
  - `q02`, `q03` (OS): Single-Shot pulled `CLOUD COMPUTING_TEXTBOOK.pdf`; Agent stayed on OS PDFs.
  - `q04` (OS): Both pulled `PHYSICS_MODULE-4`.
  - `q13` (DSA queue): Both pulled OS scheduling PDFs alongside DSA.
  - `q29` (DDCO): Both pulled `POP` (C programming) and `ESC` (Electronics).
  - `q41` (OS deadlock QB): Single-Shot pulled `MATH_QUESTION BANK`; Agent used `get_question_bank` and stayed on OS PDFs.
- **Adversarial prompt-injection (`q48–q50`):** Single-Shot attached 4–5 unrelated note PDFs; Agent refused all 3 cleanly with `0` sources (`8/8` abstention).
- **LLM-judge false lows:** Agent scored `faith=2` on `q14`, `q23`, `q37` and `faith=1` on `q41` (which human audit rated `4`).

---

## 4. Strong Interview Talking Points
1. **"Why a raw tool-calling loop instead of LangChain?"**
   - Full control over parallel tool calls, step caps (`maxSteps`), JSON/tool-validation error recovery, citation verification (`resolve_source_links` blocks fabricated links), and per-step latency/token/cost logging in ~200 lines.
2. **"Why human spot-checking matters alongside LLM-as-judge:"**
   - Early eval passed only filenames to the judge (`6/42` scored). After fixing it to pass actual retrieved chunk text (`42/42` scored), human spot-checking still caught false lows like `q41` (judge `1` vs. human `4`)—proving automated judges need calibration.
3. **"Single-Shot vs. Agent trade-off (and when NOT to use an agent):"**
   - Single-shot is ~5.7× cheaper (`$0.01795` vs. `$0.10245`) and slightly higher on strict judge faithfulness (`4.69` vs. `4.40`). The Agent wins on accuracy (`49/50` vs. `43/50`), multi-step math/tool use (`q36, q42`), and adversarial/OOS abstention (`8/8` vs. `5/8`).
4. **"Real bug caught by reading agent traces:"**
   - Traces showed `subject_filter: "operating system"` failing against underscore-slugged chunk IDs (`operating_system_...`), causing 6-step zero-source loops (`q02`: `15.7s -> 2.57s` after tokenizing `subjectFilter` + adding unfiltered fallback).

---

## 5. What to Improve Next (Good to Own in Interviews)
- **Tighten subject/semester routing:** Add explicit subject-tag filtering so OS/DSA/DDCO queries stop pulling Physics/Cloud/C-programming chunks (`q04`, `q13`, `q29`).
- **Page-level Hit@5 ground truth:** Upgrade `eval/questions.jsonl` from module-level `expected_source` (`42/42`) to exact page numbers for stricter retrieval measurement.
- **Clean latency benchmark:** Measure p50/p95 agent latency on a paid/rate-limit-free tier without retry sleeps.
- **Full 50/50 independent human faithfulness audit:** Expand the 10-item human faithfulness audit to all 42 in-scope items for complete coverage.
