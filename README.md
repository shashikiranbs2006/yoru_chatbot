# Yoru — cited answers from BMSIT notes

Yoru is a Node.js/Express academic assistant. It routes notes and question-bank requests, searches 5,518 indexed text chunks, asks a Groq-hosted model to answer from retrieved text, and links answers to matching course documents and page numbers. The browser UI supports guest use and optional Google sign-in.

## What works

- Academic questions, direct notes lookup, and question-bank requests through `POST /chat`.
- Exact filename/page matching for citations where the chunk filename matches a known PDF (5,304 of 5,518 current chunks); unmatched chunks do not get guessed links.
- BM25-style keyword search over the checked-in chunks by default. Optional local vector search uses the existing Chroma index and Ollama `nomic-embed-text` for query embeddings. The response reports `retrieval_mode`.
- Session-scoped chat history, limited to 20 turns. It is held in Express's default memory session store and is lost on server restart. This is a single-instance demo, not durable account history.

Custom document upload is not implemented. The UI no longer advertises it.

## Run locally

Requirements: Node.js 20+ and a Groq API key. Copy `env.example` to `.env`, set `GROQ_API_KEY` and a random `SESSION_SECRET`. Do not commit `.env`. Groq may offer a free tier, but check your account's current limits and billing settings before using it.

```bash
npm ci
npm start
```

Open `http://localhost:4000`. The hosted/default path needs no Docker, Chroma, Ollama, or Gemini. The LLM still needs a working Groq key. Google sign-in also needs `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL`; guest access does not.

## Optional local vector search

The checked-in Chroma collection was built with local Ollama `nomic-embed-text` embeddings. To query it semantically, run Chroma and Ollama locally, pull that model, and set `ENABLE_VECTOR_SEARCH=true`. Ollama produces query vectors; Groq still writes the answer. This mode is optional and is not used by the single-container hosted deployment.

```bash
docker compose up -d
ollama pull nomic-embed-text
ollama serve
# In .env: ENABLE_VECTOR_SEARCH=true
```

The existing index is reused; no new embeddings or paid embedding API are required. If either local service is unavailable, Yoru falls back to keyword search. The repository contains extracted chunks but no end-to-end PDF extraction pipeline. The old `stage3_embeddings2/` and `stage4_upload/` scripts document how the checked-in index was built; rerunning them requires local Ollama and source chunks.

## Architecture

```mermaid
flowchart LR
  Browser --> Express
  Express --> Intent[Groq intent classifier]
  Intent --> Notes[Direct file lookup]
  Intent --> QB[Question-bank extraction]
  Intent --> Search[Vector or keyword retrieval]
  Search --> Answer[Groq grounded answer]
  Answer --> Sources[Exact file and page resolver]
  Sources --> Browser
```

The server is in `rag_chatbot.js`; the framework-free multi-step agent is in `agent.js` with 8 tools in `tools.js` (6 core notes/math/citation tools + 2 optional web/diagram tools gated by `allowWeb`). The UI is in `public/` with a **Notes Only / Web + Diagrams** toggle, collapsible **Agent Steps** timeline, inline **Diagram Gallery + Lightbox**, and split note/web source chips. `keyword_search.js` ranks the checked-in chunks with BM25 + bigram phrase/filename boosting. `embedding.js` supports optional local Ollama queries with Reciprocal Rank Fusion (`reciprocalRankFusion`) against the existing Chroma collection. `source_resolver.js` maps page filenames to the 171 Drive links in `file_index.json`. The corpus is in `stage2_chunks/`.

## API

| Method | Route | Purpose |
| --- | --- | --- |
| POST | `/chat` | Ask a question (1–2,000 characters). Returns an answer, sources, and retrieval mode. |
| GET | `/health` | Process liveness and configured embedding model. |
| GET | `/ready` | 200 when the Groq client and local corpus are configured; also checks Chroma/Ollama when vector mode is enabled. |
| GET, POST, DELETE | `/chatHistory`, `/saveChat`, `/chatHistory` | Read, save, and clear the current cookie session's history. |
| GET | `/auth/user`, `/auth/google`, `/auth/google/callback` | Optional sign-in/profile. |
| POST | `/auth/logout` | Clear the login and session. |

Example:

```bash
curl -X POST http://localhost:4000/chat -H "Content-Type: application/json" -d '{"question":"Explain deadlock in operating systems"}'
```

## Verify & Evaluate

```bash
npm test
npm run eval:retrieval
node eval/run.mjs            # 50-item offline retrieval eval (pass --live with GROQ_API_KEY for end-to-end LLM eval)
node --check rag_chatbot.js agent.js tools.js public/script.js
```

### Measured Evaluation Results (`improvements` branch)

| Suite | Cases | Hit@5 / Citation Coverage | Abstention | Avg Faithfulness | Avg Steps | Total Cost | Latency (p50 / p95) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `eval:retrieval` (offline, 40 items) | 40 | `35/35` | `5/5` | — | — | — | `78 ms / 106 ms` |
| `eval/run.mjs` (offline retrieval, 50 items) | 50 | `42/42` | `5/8` * | — | — | — | `42 ms / 46 ms` |
| `eval/run.mjs --live` (8-tool Raw Agent, 50 items) | 50 | `41/42` in-scope cited | **`8/8`** | **`4.33 / 5`** | `2.18` | `$0.09173` | `24.3s / 91.0s` |

*\*Note: In the 50-item offline retrieval suite, all 5 pure out-of-scope topics abstained (`5/5`), while the 3 adversarial prompt-injection cases (`q48–q50`) matched generic CS keywords (`system`, `process`, `notes`) at retrieval time. In the live agent run (`eval/results_agent.jsonl`), the agent blocked and abstained on all `8/8` out-of-scope and adversarial prompts (`sources=0`). The 1 in-scope item without PDF citations (`q38`) was a pure virtual-address-space calculation solved via `calculator`. Live runs used Groq free-tier models (`openai/gpt-oss-20b`, `openai/gpt-oss-120b`, `qwen/qwen3.8-27b`) with `allowWeb=false`.*

GitHub Actions runs `npm test`, `npm run eval:retrieval`, and syntax checks. Tests cover request validation, session isolation, output escaping, retrieval ranking, RRF fusion, safe math parsing, SSRF URL blocking, mocked multi-step agent loops, and citation mapping. Live answer quality and deployment behavior require a valid Groq key; they are not proven by offline tests.

The [local retrieval report](docs/evaluation.md) records 40 development prompts and the exact measurement limits. Do not present those numbers as independent answer accuracy.

## Deployment and limitations

`Dockerfile` and `render.yaml` provide a single-container deployment path for keyword retrieval. Verify a real deployment before calling it production-ready. Vercel configuration remains in the repo but has not been revalidated for this version. Vector search is local-only unless you separately host Ollama and Chroma.

The current source links are Google Drive download URLs; a page number is displayed in Yoru, but the Drive viewer may not open at that page. Model answers can be unsupported even with retrieved text, so inspect citations. The evaluation set and measured quality report are tracked in `tasks/todo.md` and are required before claiming accuracy or latency on a résumé.

The maintainer has confirmed permission to publish the BMSIT course corpus and derived index. Verify that each external document link remains accessible and that any additional material has the same permission before indexing it.
