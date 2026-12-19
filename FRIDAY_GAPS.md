# Friday gaps: status (17 Dec, updated 19 Dec)

This was the list of what the Wednesday harness lacked for an unknown client. The gaps still open are in [CLAIMS.md](CLAIMS.md#gaps-disclosed).

| Gap (Wednesday) | Status | Where |
|---|---|---|
| The app was written outside the run | Done: during the run, a builder model writes `decide()` from the mold | `src/gen/build.mjs` |
| Holdout checks | Done: an examiner on another model writes them into a separate checks repo; the builder is told only rule ids | `src/gen/build.mjs`, `<product>-checks` |
| Check strength | Measured (mutation testing), not enforced | `build/<version>.json` |
| Discovery tuned to Halden | Done: interview in rounds, each planned from the answers so far; general mold/v1 | `src/discovery.mjs`, `src/gen/mold.mjs` |
| Delivery kinds | `ticket.*`, `schedule.*`, approval webhooks | `src/gen/app.mjs` |
| A home per product | A repo and issues per product, bot identity, commits naming the issue and run. GitHub needs `gh` login or `SIMHOURS_GIT_REMOTE` | `src/gen/repo.mjs` |
| Versions | Separate desk per version in one process, with health-checked switching (not separate processes) | `src/harness.mjs` |
| Guiderails | Budget stop, kill switch, cost per delivery in the ledger | `src/infra.mjs` |
| Sandbox | Image builds and passes `tests/container-e2e.mjs`; the signing-secret variable name is still a guess | `Dockerfile`, `src/http.mjs` |
