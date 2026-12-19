# Claims

Each claim names the file or test that shows it. Anything the harness does **not** do is in the last section.

## Contract and front door

| Claim | Evidence |
|---|---|
| Implements Factory contract v1 (`describe`, `submit_order`, `order_status`, `deliver`) over the Sim Hours relay and over HTTPS | `src/harness.mjs` (tools), `src/relay.mjs`, `src/http.mjs`; `tests/relay-e2e.mjs`, `tests/container-e2e.mjs` |
| `submit_order` answers at once; the same `order_id` is one order | `src/harness.mjs`; `tests/e2e.mjs` |
| `deliver` deduplicates on `request_id`; a repeat returns the first result | `tests/e2e.mjs`, `tests/generic-e2e.mjs` ("same request_id twice: first result") |
| HTTPS calls and webhooks are verified with Standard Webhooks signatures; a repeated `webhook-id` returns its first result | `src/http.mjs`; `tests/container-e2e.mjs` (16 checks) |
| Runs as a linux/amd64 OCI image with the front door on `$PORT` | `Dockerfile`; `tests/container-e2e.mjs` |

## Discovery and the mold

| Claim | Evidence |
|---|---|
| Every person is asked questions planned from the brief, their role and the policy pages, one topic per question | `src/discovery.mjs`, `src/gen/mold.mjs` (`planQuestions`); `conversations/` |
| Each rule in the mold names who said it (person and quote); anything nobody said is a marked default with a reason | `src/gen/mold.mjs` (`MOLD_SPEC`, `normalizeMold`); `mold.json` in each product repo; release notes (`releaseNotes`) |
| The facts list covers every rule input: a second pass adds what's missing, and plumbing and parameters are removed from it | `src/gen/mold.mjs` (`auditFacts`) |

## Building and checking

| Claim | Evidence |
|---|---|
| The builder sees only the mold. The examiner writes checks on a different model, and they are stored in a separate checks repo | `src/gen/build.mjs` (`implement`, `examine`); `src/gen/pipeline.mjs`; the `<product>-checks` repo |
| On a failure the builder is told only rule ids, never a check's facts or expected values | `src/gen/build.mjs` (`buildVersion`: `feedback`) |
| The gate compares the exact actions the code decides (tool and arguments), not only the money | `src/gen/actions.mjs` (`compareActions`), `src/gen/build.mjs` (`judge`, `actionCoverage`); `tests/gen.test.mjs` |
| Money and action checks run 3 times; mutation testing plants logic, action and money bugs and records how many the checks catch | `src/gen/build.mjs` (`runChecks`, `mutate`); `build/<version>.json` in each product repo; ledger rows `evaluate.mutation` |
| Code that reads undeclared facts is rejected | `src/gen/build.mjs` (`undeclaredFacts`) |
| Checks the referee rules wrong are set aside (at most a third of them) and recorded, not silently dropped | `src/gen/build.mjs` (`adjudicate`); `set-aside.json` in the checks repo; ledger rows `evaluate.gate` |

## Live operation

| Claim | Evidence |
|---|---|
| Every side effect runs once per business case: retries, duplicate events and re-sends under new ids do not repeat it | `src/app/world.mjs` (`effect`), `src/gen/app.mjs`; `tests/e2e.mjs`, `tests/generic-e2e.mjs` ("re-sent under new ids: no money moves twice") |
| Above the approval limit nothing moves until a person approves; a duplicated approval webhook pays once | `src/gen/app.mjs` (`guard`, `webhook`); `tests/generic-e2e.mjs` ("K1 after approval: refunded 108.00 once"); Halden: `tests/e2e.mjs` |
| An amount that only the customer's text mentions is never paid, whether the code or the backup agent decides | `src/gen/app.mjs` (`readFacts`, `decisionProblems`: amounts must come from the records); `tests/gen.test.mjs` ("$50 that only the customer's message mentions"); `tests/generic-e2e.mjs` (K7) |
| The backup agent acts only when a second model, asked separately, would do the same; otherwise a person gets the case | `src/gen/app.mjs`, `src/gen/actions.mjs` (`disagreement`); `tests/gen.test.mjs` |
| A delivery cut off by a restart finishes once | `tests/resume.mjs` |
| Changes go live blue-green: the new version starts beside the old, the switch happens while traffic continues, and each answer names the version that served it | `src/harness.mjs`, `src/gen/pipeline.mjs` (`shipGenericChange`); `deliveries/*.csv` (`served_by_version`) |
| Every model call is a ledger row with stage, model, tokens, cost, time and outcome; stage rows carry their commit and run | `src/infra.mjs` (`ledger`, `llmCall`); `ledger/*.csv` |
| A budget stop and a kill switch | `src/infra.mjs` (`modelsAllowed`) |

## Gaps (disclosed)

1. **Halden Trail has no product repo from its runs.** The Wednesday runs used a hand-written refund desk (`src/app/`), written outside the run with an AI coding agent. They had no per-product repo, and their releases sent no `commit_sha` (`RELEASES.md` shows "(none sent)"). Product repos, issues and commits per run exist only on the generic path built for Friday.
2. **The generic path is not deterministic.** The mold, the code and the checks are generated fresh on each run. In rehearsals against the fake client the gate sometimes passed fully and sometimes fell back to `code+agent` or the guarded agent, and the number of passing outcome checks varied between runs (see RESULTS.md). In the latest Kestrel rehearsal (generic-16) the gate rejected all the code and the backup agent ran the whole version. Cases the readings disagree on go to a person, so some routine cases are handed over that need not be. Rule wording that people can read two ways (e.g. whether a late cancellation refunds the month minus the fee, or refunds nothing) is a common cause.
3. **Mutation scores are often low.** Across rehearsals 02–11 the checks caught between 0 of 6 and 7 of 7 planted bugs. From 18 Dec wrong actions and wrong money are planted too, and most are caught, but a high score does not show that the checks are right (`evidence/rehearsals/`; per version in `build/*.json`). Check strength is recorded, not enforced.
4. **Model independence is partial.** The referee runs on the same route as the builder (the strong route). It sees no code and no other checks, but it is not a third independent model. When NVIDIA fails, the examiner falls back to Gemini 3.1 Flash-Lite: a different model from the builder (Gemini 3.5 Flash-Lite), but the same family. Rehearsal 10 shows this. The other way round, when Gemini's strong model returns 503 the builder falls back to Nemotron, which is also the examiner, so one model can write both (rehearsal generic-12).
5. **The container image is not part of this submission.** The sandbox run was dropped this week. The image was last built and tested on 17 December, before the 18 December changes, and has not been rebuilt since.
6. **GitHub.** Without `gh` login or `SIMHOURS_GIT_REMOTE`, repos stay local and issues are kept in `ISSUES.md` inside the product repo.
7. **No real money.** Costs are list price × tokens; both providers were used on free tiers.
8. **Blue-green inside one process.** Each version is a separate desk object with its own decide() code, running beside the old one in the same Node process and sharing one store (so a switch cannot pay twice). The versions are not separate containers.
9. **The gate missed money in some rehearsals, up to rehearsal 12 (18 Dec).** Examiners sometimes wrote the expected money as a list (`money: [...]`), which the gate did not read, so those checks passed whatever the code paid. In Kestrel rehearsal 12 this was true of every check set, and code that left out a due refund was released. It is fixed and tested (`tests/gen.test.mjs`, "expected money written as a list is compared"). The check files of rehearsals 02–11 were not kept, so their gate figures in RESULTS.md may overstate how much money was checked.
10. **Wrong actions did happen in rehearsals on 18 Dec**: an appointment cancelled inside the notice period (clinic-02, clinic-04) and refunds that were not due (generic-12, generic-15, and again in generic-17 on 19 Dec). The causes found were fixed, except one: "a $25 fee is taken from any refund due" after "no refund of past months" can be read as owing the current month, and the models read it that way. Two readings that agree can both be wrong, so this can still happen.
11. **Not every rule is shown to have a check.** The examiner is asked for at least two cases per rule, and the gate enforces coverage for actions, but nothing enforces it for rules. Rules about scheduled jobs, retries, webhooks and reply wording are carried out by the app and are not covered by the generated checks.
12. **The first Friday run (01a28c6b, 19 Dec) scored 0 because of a harness bug.** One timeout on the first call to the client's services failed the whole order, and it was not tried again. Connection trouble is now retried until the run expires (`src/harness.mjs`, `keepTrying`; `tests/bad-connection.mjs`).

## Note to a client

**What is enforced in plain code.** One payment per case, nothing above your approval limit without a person's yes, and no amount that appears only in a customer's message. When the software is unsure, it is built to pass the case to your team.

**What you should not assume.** The rules are read from conversations by AI models, and the code is written by one. In rehearsals this sometimes produced a wrong rule or a wrong decision (gaps 2, 9 and 10). A passed gate means the code agreed with the checks, not that the checks were complete.

**Before you let it work alone:**
1. Read the rules list (`mold.json`) and correct it. Look first at the rules marked as defaults, because nobody on your team stated them.
2. Give us ten to twenty real past cases with the right answers, and compare the results.
3. Start in test mode with a person reviewing every payment, then raise the approval limit in steps.
4. Expect some routine cases to reach your team, especially in the first weeks.
5. Name one person who confirms each policy change before it goes live.

It has only been run on simulated clients. It has never handled real money or real customer data.
