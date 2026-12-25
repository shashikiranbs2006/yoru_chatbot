# Retrieval evaluation (local baseline)

Run `npm run eval:retrieval`. The 40 manually labeled prompts are in `data/eval_questions.json`: 35 in-scope questions across OS, DSA, and DDCO modules, plus five out-of-scope questions. Each in-scope label names an expected source document, not an exact answer or page. The script ranks the checked-in 5,518 chunks with `keyword_search.js` and checks whether a chunk from that document is in the top five. It also checks whether at least one top-five chunk maps to a Drive citation.

Observed on 2026-11-16, local Node.js 24 on this workstation:

| Metric | Result |
| --- | ---: |
| Document hit@5 | 35/35 |
| At least one resolvable citation@5 | 35/35 |
| Empty retrieval for out-of-scope questions | 5/5 |
| Search latency p50 / p95 | 30 ms / 35 ms |

These are **development-set retrieval results**, not an independent accuracy claim: the current search and abstention rule were adjusted while inspecting these prompts. A cited document can still be the wrong page, and a generated answer can still be unsupported. Before making a résumé claim about answer quality, add held-out questions labeled with expected pages and independently review generated answers for support. The evaluation does not call Groq and incurs no provider usage.
