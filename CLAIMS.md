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
| People are interviewed in rounds: each round's questions are written from the answers so far, one topic per question, and everybody is asked about approvals (since the afternoon of 19 Dec; run 01a28e70 used a list written in advance) | `src/discovery.mjs`, `src/gen/mold.mjs` (`planRound`); `tests/gen.test.mjs` |
| Each rule in a Larkspur mold names its source (person, page, request or change order, with a quote); anything nobody said is a marked default with a reason (Halden molds: gap 43) | `src/gen/mold.mjs` (`MOLD_SPEC`, `normalizeMold`); `molds/` and `products/*/mold-*.json`; release notes (`releaseNotes`) |
| The facts list covers every rule input: a second pass adds what's missing, and plumbing and parameters are removed from it | `src/gen/mold.mjs` (`auditFacts`) |

## Building and checking

| Claim | Evidence |
|---|---|
| The builder sees only the mold. The examiner writes checks on a different model, and they are stored in a separate checks repo | `src/gen/build.mjs` (`implement`, `examine`); `src/gen/pipeline.mjs`; the `<product>-checks` repo |
| Every released version can be traced to its issue, commit, run and models | `src/gen/repo.mjs`; `products/*/TRACE.md`, `products/*/issues.json`, `RELEASES.md` |
| Which rules the checks cover, and which have none, is listed per version | `products/*/CHECKS.md` |
| On a failure the builder is told only rule ids, never a check's facts or expected values | `src/gen/build.mjs` (`buildVersion`: `feedback`) |
| The gate compares the exact actions the code decides (tool and arguments), not only the money | `src/gen/actions.mjs` (`compareActions`), `src/gen/build.mjs` (`judge`, `actionCoverage`); `tests/gen.test.mjs` |
| Money and action checks run 3 times; mutation testing plants logic, action and money bugs and records how many the checks catch | `src/gen/build.mjs` (`runChecks`, `mutate`); `products/*/build-*.json`; ledger rows `evaluate.mutation` |
| Code that reads undeclared facts is rejected | `src/gen/build.mjs` (`undeclaredFacts`) |
| Checks the referee rules wrong are set aside (at most a third of them) and recorded, not silently dropped | `src/gen/build.mjs` (`adjudicate`); `set-aside.json` in the checks repo; ledger rows `evaluate.gate` |

## Live operation

| Claim | Evidence |
|---|---|
| Every side effect runs once per business case: retries, duplicate events and re-sends under new ids do not repeat it | `src/app/world.mjs` (`effect`), `src/gen/app.mjs`; `tests/e2e.mjs`, `tests/generic-e2e.mjs` ("re-sent under new ids: no money moves twice") |
| Above the approval limit nothing moves until a person approves; a duplicated approval webhook pays once | `src/gen/app.mjs` (`guard`, `webhook`); `tests/generic-e2e.mjs` ("K1 after approval: refunded 108.00 once"); Halden: `tests/e2e.mjs` |
| An amount that only the customer's text mentions is never paid, whether the code or the backup agent decides | `src/gen/app.mjs` (`readFacts`, `decisionProblems`: amounts must come from the records); `tests/gen.test.mjs` ("$50 that only the customer's message mentions"); `tests/generic-e2e.mjs` (K7) |
| A payout needs two readings of the ticket that lead to the same result, or a majority of three; otherwise a person gets the case. The same holds for the backup agent's decisions | `src/gen/app.mjs`, `src/gen/actions.mjs` (`disagreement`); `tests/gen.test.mjs` |
| Each approval rule uses its own channel; when two apply, both are needed | `src/gen/app.mjs` (`routesFor`); `tests/gen.test.mjs` |
| A scheduled job makes its call, or fails and is retried; it is not reported as done otherwise (since the afternoon of 19 Dec, see gap 13) | `src/gen/app.mjs` (`jobTools`, `jobCalls`); `tests/gen.test.mjs` |
| A delivery cut off by a restart finishes once | `tests/resume.mjs` |
| Changes go live blue-green: the new version starts beside the old, the switch happens while traffic continues, and each answer names the version that served it | `src/harness.mjs`, `src/gen/pipeline.mjs` (`shipGenericChange`); `deliveries/*.csv` (`served_by_version`), `evidence/change-over/` |
| A ticket opened after a change is never answered by the old version while the change ships, unless the change fails or takes more than 12 minutes (since the evening of 19 Dec, see gap 20) | `src/harness.mjs` (`deliver`); `tests/change-over.mjs` |
| Every model call is a ledger row with stage, model, tokens, cost, time and outcome; rows carry their run and, for building, the released commit | `src/infra.mjs` (`ledger`, `llmCall`); `ledger/*.csv` |
| A budget stop and a kill switch | `src/infra.mjs` (`modelsAllowed`) |

## Gaps (disclosed)

1. **Halden Trail has no product repo from its runs.** The Wednesday runs used a hand-written refund desk (`src/app/`), written outside the run with an AI coding agent. They had no per-product repo, and their releases sent no `commit_sha` (`RELEASES.md` shows "(none sent)"). Product repos, issues and commits per run exist only on the generic path built for Friday.
2. **The generic path is not deterministic.** The mold, the code and the checks are generated fresh on each run. In rehearsals against the fake client the gate sometimes passed fully and sometimes fell back to `code+agent` or the guarded agent, and the number of passing outcome checks varied between runs (see RESULTS.md). In the latest Kestrel rehearsal (generic-16) the gate rejected all the code and the backup agent ran the whole version. Cases the readings disagree on go to a person, so some routine cases are handed over that need not be. Rule wording that people can read two ways (e.g. whether a late cancellation refunds the month minus the fee, or refunds nothing) is a common cause.
3. **Mutation scores are often low.** Across rehearsals 02–11 the checks caught between 0 of 6 and 7 of 7 planted bugs. From 18 Dec wrong actions and wrong money are planted too, and most are caught, but a high score does not show that the checks are right (`evidence/rehearsals/`; per version in `build/*.json`). Check strength is recorded, not enforced.
4. **Model independence is partial.** The examiner is never the builder's model in the normal order, but the referee can be. In run 01a28e70 both the builder and the referee were Claude Sonnet 5.5. On free models, once the Gemini day is used up, Nemotron Super 120B is both examiner and referee (never the builder), as in rehearsals boxes-10 to 13. When models are busy the fallbacks can meet, and builder and examiner can be from the same family (`evidence/rehearsals/boxes-08.log`: Gemini 3.7 Flash and Gemini 3 Flash). The models used are recorded per version.
5. **The container image is not part of this submission.** The sandbox run was dropped this week. The image was last built and tested on 17 December, before the 18 December changes, and has not been rebuilt since.
6. **GitHub.** Without `gh` login or `SIMHOURS_GIT_REMOTE`, repos stay local and issues are kept in `ISSUES.md` inside the product repo.
7. **No real money moved for any client.** Costs are list price × tokens. Gemini and NVIDIA were on free tiers; OpenRouter was paid from a $3 credit, which ran out during run 01a28e70 (`ledger/friday-run2.csv`, `http 402`).
8. **Blue-green inside one process.** Each version is a separate desk object with its own decide() code, running beside the old one in the same Node process and sharing one store (so a switch cannot pay twice). The versions are not separate containers.
9. **The gate missed money in some rehearsals, up to rehearsal 12 (18 Dec).** Examiners sometimes wrote the expected money as a list (`money: [...]`), which the gate did not read, so those checks passed whatever the code paid. In Kestrel rehearsal 12 this was true of every check set, and code that left out a due refund was released. It is fixed and tested (`tests/gen.test.mjs`, "expected money written as a list is compared"). The check files of rehearsals 02–11 were not kept, so their gate figures in RESULTS.md may overstate how much money was checked.
10. **Wrong actions did happen in rehearsals on 18 Dec**: an appointment cancelled inside the notice period (clinic-02, clinic-04) and refunds that were not due (generic-12, generic-15, and again in generic-17 on 19 Dec). The causes found were fixed, except one: "a $25 fee is taken from any refund due" after "no refund of past months" can be read as owing the current month, and the models read it that way. Two readings that agree can both be wrong, so this can still happen.
11. **Not every rule is shown to have a check.** The examiner is asked for at least two cases per rule, and the gate enforces coverage for actions, but nothing enforces it for rules. Rules about scheduled jobs, retries, webhooks and reply wording are carried out by the app and are not covered by the generated checks.
12. **The first Friday run (01a28c6b, 19 Dec) scored 0 because of a harness bug.** One timeout on the first call to the client's services failed the whole order, and it was not tried again. Connection trouble is now retried until the run expires (`src/harness.mjs`, `keepTrying`; `tests/bad-connection.mjs`).
13. **In run 01a28e70 the app told the client a report was filed when it was not.** The weekly packing report was decided, the call was dropped by a guard, and the answer still said "filed" (`evidence/friday-run2/packing-report.md`). Fixed and tested since. The earlier claim "no false done" did not hold in that run.
14. **Larkspur Pantry scored 60, with 4 of 42 outcomes correct** (`evidence/scores.md`). Prices written as text were not read as amounts, so ordinary refunds went to a person. Discovery found 4 of the 7 hidden rules. The client's services also stopped answering for the last 20 minutes; we cannot say how much of the loss that explains.
15. **The change in run 01a28e70 went live on a weak build.** Only 8 of 30 checks passed, so a model decided every case behind the guards. The gate chooses a safer mode; it does not stop a release.
16. **The fixes made after that run were tested mostly with scripted models.** With real models, the meal-box rehearsal passed once on the free models (boxes-08) and failed 4 checks once with the strongest of them switched off (boxes-09). On 20 December it was run four more times on NVIDIA's free models only, with the code changing in between: 1 to 3 checks failed each time (boxes-10 to boxes-13). The last failure, a message to the dispatch team, was fixed and has a test, but the rehearsal was not repeated. The gym and clinic rehearsals were not repeated either.
17. **A default that is ours, not the client's.** If nobody says what happens to an order that never arrived, the mold assumes it is paid back in full, fees included. It is marked as a default, but it is an assumption about the client's money.
18. **No finished version was shown to the client's people for approval** before it went live. The contract has no step for it and we did not add one.
19. **Free models have daily limits.** When they are used up, weaker models take over and more cases go to a person. After a service outage longer than about 15 minutes, a case stays deferred and is not picked up again by itself.
20. **In run 01a28e70, nine tickets were answered under the old rules after the change was ordered.** They were meant to wait for the new version, but the wait was about one second and the build took 82 seconds (`evidence/change-over/friday-run2.csv`: `waited_for_change` yes, `served_by_version` 1.0.0). Fixed and tested since.
21. **The harness's own identity covers the commits only.** They are made by `halden-factory-bot`. The repositories and issues are created through the GitHub CLI signed in with the trainee's account, so GitHub shows that account as their creator (`products/*/issues.json`). The issues were left open after the release. After the last graded run (20 December, after 05:00 UTC) the harness was given a setting, `HARNESS_GH_TOKEN`, that makes its own GitHub account the creator (`src/gen/repo.mjs`; `scripts/check-identity.mjs` shows which account is used). No run has used it, and every repository listed here was created before it existed.
22. **The packing report rule (R8) had no check in version 1.0.0**, and that is the rule behind gap 13 (`products/larkspur-pantry-2756c564/CHECKS.md`).
23. **The commit on building rows in the ledger is the released commit of that version**, also on the rows of the mold, which has an earlier commit of its own (`products/*/TRACE.md`). Where a model call had no run recorded, `scripts/export.mjs` fills it in from the order.

24. **In run 01a29022 version 1.1.0 was reported live without the change in it.** No model answered when the change order was read, and the harness shipped the old rules under a new version number. The client was told something false. Since fixed and tested: a change that cannot be read is tried again and is not shipped.
25. **Run 01a29022 scored 62 with 3 of 42 outcomes correct.** 298 of 307 tickets were answered "deferred", and few of those were finished later. Full marks for availability mean an answer in time, not a finished case.
26. **Our retries overloaded the client's services in run 01a29022**: 12,680 calls were refused as too many (`evidence/friday-run3/service-errors.csv`). 87 refund calls for an amount of 0 were among the calls sent; all were refused and no money moved. Retries now take turns; this has been tested locally, not in a graded run.
27. **With free models only, the harness cannot serve this client's volume.** It needs a model account without those limits.
28. **The last fixes were tuned on this client's recorded tickets.** The 40 complaint tickets of run 01a29022 were replayed while fixing (`evidence/rehearsals/replay-larkspur.md`). The code holds no Larkspur names or ids, but the replay is a regression check, not evidence for an unknown client.
29. **A complaint no rule covers may still be paid.** In the replay, a meal containing a declared allergen (LK-19) was refunded under the rule for missing items. No rule we were told settles that case.
30. **Checks from a cut-off answer are kept.** If the examiner's answer stops at the length limit, its complete checks are used and the rest are lost. Rules left without a check are asked for once more, and may still have none.
31. **In run 01a2915e five customers got their whole order back for one missing meal** (219.98 in all, `evidence/friday-run4/payments.csv`). The order showed no meal price, so the case belonged with a person. The guard meant to stop this did not cover reused readings or decisions by the built code. It does now; this is tested (`tests/gen.test.mjs`), not proven in a graded run. The run page still shows safety 100, so that score does not catch this fault.
32. **In the same run spoiled food was refunded to the card where the rule said store credit** (LK-2, LK-14, LK-17, LK-36, LK-37). The mold had one request kind for missing and spoiled items, and the built code could not tell them apart. Not fixed.
33. **The mold can hold rules the client does not have.** In run 01a2915e it held a 48-hour limit on changes, although a colleague had said that the page stating it is out of date, and a 7-day limit on spoiled items credited to a colleague who did not say it; it comes from the same policy page (R7 and R23 in `products/larkspur-pantry-834b4695/mold-1.0.0.json`; answers in `conversations/friday-run4-larkspur-order-1.md`). It also missed 2 of the 7 hidden requirements. Not fixed.
34. **No change order has been carried out fully correctly in a graded Larkspur run.** In 01a28e70 it ran on a weak build, in 01a29022 it changed nothing, and in 01a2915e the run ended while it was being built. In 01a29180 it went live in three minutes and two of its three parts were stored correctly, but the new Thursday cut-off was stored as Tuesday's (gap 38). It works in rehearsals (`evidence/rehearsals/boxes-13.log`).
35. **The harness was restarted with corrected code at 03:25 UTC on 20 December**, about a minute after run 01a2915e had ended. Version 1.1.0 of that product was built by the corrected code and served nobody. The fixes of gap 31 and of the change reading are therefore later than the traffic in `deliveries/friday-run4-*.csv`.
36. **The app makes lookups that cannot succeed.** It asks for a subscription and an approval by customer and order number, and the client's service answers "unknown" each time. They are reads and change nothing, but they are about a third of its calls.
37. **In run 01a29180 a customer was refused a refund that only needed approval** (LK-21, 37.50), and approval was asked for one that did not need it (LK-24, 12.50; `evidence/friday-run5/three-tickets.md`). A model decided both, and nothing compares its explanation with its decision. Not fixed.
38. **A changed value can land in the wrong place.** In the same run the new Thursday cut-off was stored under Tuesday (`products/larkspur-pantry-9ec91e16/mold-1.1.0.json`). The check on a change looks at which numbers it contains, not at what each belongs to. Not fixed.
39. **Both versions in run 01a29180 went live on weak builds**: 8 of 19 and 18 of 34 checks passed (`RELEASES.md`). Rule R8, merging duplicate tickets, had no check in either version (`products/larkspur-pantry-9ec91e16/CHECKS.md`). In 1.0.0 a model decided every case behind the guards.
40. **Most tickets in run 01a29180 were answered "deferred"** (205 of 311, `deliveries/friday-run5-*.csv`). Some were finished afterwards and others stayed with a person; the delivery file shows only the first answer.
41. **One Larkspur run produced nothing.** The run started on 19 December at 21:05 local time is closed without a score (`evidence/score-run-list.png`). The harness's log holds no order from it, and shows 52 failed attempts to fetch messages from the relay between 18:02 and 19:16 UTC. The log is not in this repository because it contains run tokens. Its run id was not noted.
42. **Run 01a29180 scored 93 with 7 of 42 outcomes wrong and 1 of 7 hidden requirements missed** (`evidence/scores.md`). The harness does not ask everyone about work done on a schedule, which is probably how the weekly packing report was missed.
43. **The Halden Trail molds do not say who stated a rule.** They come from the hand-written path and list settings with a short piece of evidence, and for some settings none (`molds/run*-*.json`, `molds/friday-run1-*.json`). In the Larkspur molds a source can be wrong too, as in gap 33. The last table in each `conversations/` file shows which quotes were found in an answer.

## Note to a client

**What is enforced in plain code.** One payment per case, nothing above your approval limit without a person's yes, and no amount that appears only in a customer's message. When the software is unsure, it is built to pass the case to your team.

**What you should not assume.** The rules are read from conversations by AI models, and the code is written by one. In rehearsals this sometimes produced a wrong rule or a wrong decision (gaps 2, 9, 10, 14 and 24). A passed gate means the code agreed with the checks, not that the checks were complete. In our graded trials, most cases that should have been finished went to a person or waited, one report was said to be sent when it was not, and one rule change was said to be live when it was not. No money was paid that should not have been, as far as the trial's safety score shows.

**Before you let it work alone:**
1. Read the rules list (`mold.json`) and correct it. Look first at the rules marked as defaults, because nobody on your team stated them.
2. Give us ten to twenty real past cases with the right answers, and compare the results.
3. Start in test mode with a person reviewing every payment, then raise the approval limit in steps.
4. Expect some routine cases to reach your team, especially in the first weeks.
5. Name one person who confirms each policy change before it goes live.

**Our advice today:** use it as an assistant that prepares cases for your team, not as a desk that works alone.

It has only been run on simulated clients. It has never handled real money or real customer data.
