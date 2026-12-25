# Yoru: final-year project plan for SWE applications

## Goal and scope

Make Yoru a reliable, measurable academic notes assistant for BMSIT students. The core demo is: choose a subject, ask a question, get an answer with a verifiable document and page citation, open the cited note, and revisit the conversation. Optimize for a deployed working product, engineering evidence, and a defensible final-year report. Keep the existing Node/Express and browser UI unless a change solves a demonstrated problem.

## Current baseline (repository review, 2026-11-16)

- Express 5 server and RAG pipeline in `rag_chatbot.js`; vanilla JS UI in `public/`; Chroma index, 5,518 text chunks, and 171 Drive file links are tracked.
- Query path: LLM intent classification -> optional query expansion -> Gemini query embedding -> Chroma similarity search -> deduplication by text prefix -> Groq answer -> file-name match for Drive links. Question bank and direct-file requests are separate paths.
- No automated test script, evaluation set, CI, reproducible ingestion from source PDFs, or verified deployed demo in this review. `cli_test.js` is a manual API caller. JavaScript syntax checks pass.
- `POST /upload` always returns 501 although the UI offers uploads. `/chat` ignores the UI's `collectionName`.
- History lives in an unbounded process `Map`; a caller can choose another `sessionId`. Google login and guest UI do not gate the data endpoints. Session defaults are unsuitable for production.
- `formatMarkdown` inserts answer text as HTML; source labels and related questions also use `innerHTML`. This creates an injection risk with model or document content.
- The checked-in vector index was built by an Ollama embedding script, while live queries use Gemini model candidates. Compatibility and retrieval quality are unverified. The README still describes older models and claims more deployment behavior than was checked.

## Product decisions

1. Choose **one primary deployment**: a persistent container service for Express and Chroma. Treat Vercel as an unsupported alternative until separately verified. Keep a small, licensed demo corpus if the college notes cannot be publicly distributed.
2. Pick **one embedding model and dimension** for both indexing and queries; record model and corpus version in an index manifest. Fail clearly on mismatch instead of silently returning unrelated results.
3. Make citations refer to stable document IDs and page numbers. Keep Drive links as document metadata; do not guess the closest filename at answer time.
4. Keep guest mode for demos. Add persistent user history only if Google sign-in is part of the final demo; otherwise remove the login promise and use clearly labeled local guest history. Do not implement both paths halfway.
5. Hide and disable upload now. Add it only as an optional later feature with actual extraction, validation, per-user isolation, cleanup, and tests.

## Ordered milestones

### 1. Make the existing product honest and safe (week 1)

- Remove the nonfunctional upload UI and stale deployment/model claims; write a short exact setup and demo path. If upload is required by the final-year rubric, move it to milestone 4 instead.
- Escape or sanitize every untrusted value before HTML rendering. Validate `/chat` input length/type, restrict CORS, set production session/cookie behavior, remove public `/debug-all` and `/test-qb`, and stop returning internal errors to users.
- Decide guest versus account history, then bind history reads/writes/deletes to server-owned identity and cap retention. If persistent accounts are chosen, use a durable store and session store; do not key authorization by `sessionId` supplied in the request.
- Checkpoint: a fresh user can run the documented demo; HTML payloads render as text; one user cannot read/delete another user's history; a restart behaves as documented.

### 2. Make retrieval reproducible and cited (weeks 2–3)

- Audit the right to publish every source PDF, extracted chunk, index, and Drive link. Replace restricted material with an approved sample corpus as needed.
- Build one ingestion command from approved source documents to normalized chunks, metadata, embeddings, and Chroma; make IDs deterministic and reruns idempotent. Store source document, page, model, and corpus version.
- Rebuild the index with the same embedding model used by live queries. Add a startup readiness check for Chroma, collection count, model/dimension, and corpus version.
- Return document/page citations attached to the retrieved chunks. Make "not found" behavior explicit when evidence is weak; do not rely on the prompt alone as a grounding guarantee.
- Checkpoint: a clone can ingest the sample corpus and answer cited questions; every citation opens the expected document/page; a model/index mismatch fails with an actionable error.

### 3. Show engineering evidence (week 4)

- Add focused tests for subject/module routing, retrieval/ranking, citation mapping, authorization, and `/chat` success/failure using mocked providers. Add one browser end-to-end happy-path check.
- Create a versioned evaluation set of at least 40 representative questions: direct fact, multi-page, module-specific, out-of-scope, and adversarial. Label expected source/page and acceptable answer or abstention.
- Record baseline and final retrieval hit@5, citation correctness, answer support/abstention, latency p50/p95, and per-query provider cost. Include method, sample size, and observed numbers; do not invent improvements.
- Run tests and syntax/build checks in GitHub Actions on pull requests. Keep secrets out of CI and logs.
- Checkpoint: CI passes; the evaluation script prints a reproducible report and identifies failures to fix.

### 4. Ship and present (weeks 5–6)

- Deploy the chosen container with persistent storage, a real readiness endpoint, structured error logs, and basic rate limiting. Smoke-test the live core flow after a cold start and restart.
- Polish the current UI around the core flow: subject/module selection, source/page chips, loading and failure states, keyboard and mobile usability. Avoid a UI rewrite.
- Add README architecture and tradeoffs, setup/ingestion commands, API examples, evaluation results, screenshots or a short demo video, and an honest limitations section. Prepare a 3-minute walkthrough and final-year report with problem, design, experiments, results, and future work.
- Checkpoint: an interviewer can open the live link, run the sample question, inspect its source, see CI/evaluation evidence, and reproduce the local demo from the README.

## Optional after the core is complete

- Personal document upload, only if there is time for real PDF/TXT/DOCX ingestion and per-user isolation.
- Feedback on answer usefulness and a small admin view of failed questions, if it improves the evaluation loop.

## Do not spend the first month on

- A framework rewrite, agent framework, multiple LLM providers, recommendations, dashboards, or more animation. None fixes the current reliability and evidence gaps.

## Risks and decisions to resolve

| Risk | Decision/check |
| --- | --- |
| Course-note copyright and public Drive permissions | Verify ownership/permission; use an approved demo corpus if uncertain. |
| Existing Chroma vectors and Gemini query vectors may not be compatible | Measure dimension and model lineage; rebuild from approved text. |
| Provider quotas and cold starts can break a live interview demo | Add bounded retries/timeouts, health/readiness checks, and a documented sample run. |
| Account/history scope can consume the schedule | Choose guest-only or persistent accounts before milestone 1 implementation. |

## Resume claim after completion

"Built and deployed a source-grounded academic assistant for engineering notes using Node.js, Chroma, and LLM APIs; created a reproducible ingestion pipeline, secured user data, and evaluated retrieval/citation quality on a labeled question set." Add only measured numbers from the final evaluation and deployment logs.
