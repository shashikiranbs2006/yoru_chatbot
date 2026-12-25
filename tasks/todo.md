# Yoru implementation checklist

Each task is complete only when its verification passes. Order matters; finish the checkpoint before moving on.

## Milestone 1: Honest and safe demo

- [ ] 1. Remove or complete the upload flow and align README with behavior. Verify UI and documented setup manually. Depends on: none.
- [ ] 2. Safely render model answers, citations, and question lists. Verify with HTML/script payload tests. Depends on: none.
- [ ] 3. Validate request data, secure sessions/CORS, remove debug routes, and return safe errors. Verify with API tests. Depends on: none.
- [ ] 4. Choose guest or account history, then isolate, bound, and persist it as promised. Verify two-client isolation and restart behavior. Depends on: 3.
- [ ] Checkpoint: documented core flow works locally and security tests pass.

## Milestone 2: Reproducible RAG

- [ ] 5. Audit corpus permissions and publish an approved sample plus source manifest. Verify every sample source can legally and actually be opened. Depends on: none.
- [ ] 6. Create deterministic chunking and indexing command with model/version metadata. Verify idempotent rerun and chunk count. Depends on: 5.
- [ ] 7. Use the same embedding model for ingest/query and check index compatibility at startup. Verify deliberate mismatch fails clearly. Depends on: 6.
- [ ] 8. Return exact document/page citations and abstain on missing evidence. Verify source/page against known corpus questions. Depends on: 7.
- [ ] Checkpoint: clean clone can rebuild the index and answer with correct citations.

## Milestone 3: Evidence and release

- [ ] 9. Add focused API/retrieval tests and one browser happy-path check. Verify locally and in CI. Depends on: 4, 8.
- [ ] 10. Build labeled evaluation set and reproducible metrics report. Record baseline and final results. Depends on: 8.
- [ ] 11. Deploy persistent container; verify cold-start, restart, readiness, rate limits, and live core flow. Depends on: 9, 10.
- [ ] 12. Polish core UI, document architecture/tradeoffs/results, and record short demo. Verify accessibility basics and fresh-clone setup. Depends on: 11.
- [ ] Checkpoint: live demo, CI, evaluation report, and final-year presentation are ready.
