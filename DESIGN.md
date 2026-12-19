# Design

The harness takes a client's order through Sim Hours' Factory contract v1, interviews the client's people, writes their answers into a **mold** (the rules, each with its source), has one model write the app and another write checks, releases only what the gate allows, serves the live traffic, and ships changes while traffic continues. Node 24, no npm packages, state in SQLite.

## Front door (`src/harness.mjs`, `src/relay.mjs`, `src/http.mjs`)

The four contract tools are written once and reached by relay (how every ranked run was made) or HTTPS. `submit_order` answers at once and works in the background. `deliver` is keyed on `request_id`: a repeat returns the stored first answer.

## Discovery and the mold (`src/discovery.mjs`, `src/gen/mold.mjs`)

1. Read the brief and the policy pages, and list the client's tools.
2. Interview everybody **in rounds** (up to 8, at most 60 questions per order). Each round, a model sees all the answers so far and writes short questions on one topic each. Everybody is asked about approvals. This replaced one long list written in advance, which spent questions on people who could not answer them.
3. Write `mold.json`: parameters in cents, rules, approvals with their own channels, hand-offs, and the facts each rule needs. Each rule names the person and quote it came from. Anything nobody said is marked as a default, with a reason.
4. Two more passes look for missing facts and for rules nobody stated, and a few follow-up questions are asked.

## Stages and routing (`src/gen/build.mjs`, `src/infra.mjs`)

| Stage | First choice on free models | With OpenRouter credit (Friday run 2) | Why |
|---|---|---|---|
| Mold, code, change plan | Gemini 3.7 Flash, then 3.5 Flash | Claude Sonnet 5.5 | Runs a few times per order, and an error here breaks everything after it. Best free score in the builder benchmark |
| Checks (examiner) | Gemini 3 Flash preview, then Qwen4 35B | GPT-6.1 Terra | Must not be the model that wrote the code |
| Referee, audits | Qwen4 35B | Claude Sonnet 5.5 | On free models, a third model. With credit it was the builder's model (CLAIMS, gap 4) |
| Reading a ticket | Gemini 3.5 Flash-Lite; a second and third model when needed | Claude Sonnet 5.5 | Wrong facts make right code wrong |
| Looking up, wording | Nemotron 30B, Qwen4 35B | Claude Haiku 5.5 | Many calls, low risk; plain code checks the result |
| Gate, planted bugs, deploy, guards | none | none | Plain code, so repeatable |

Each free model has its own daily limit, so work is spread over several and a model whose day is used up is skipped. A live call waits 15 seconds at most, and a model that gave no answer in time is asked last for five minutes. The benchmark behind the choice is in `evidence/builder-benchmark/`. Every model call is a `ledger` row with stage, model, tokens, cost, time, outcome and commit. Model calls stop at 90% of the budget or when a `KILL` file appears.

## Where the checks live, and how the builder is kept from them

- The examiner writes its checks from the mold, into a **separate repository** (`<product>-checks`). After a run they are copied here: `products/<name>/checks-<version>.json`, and `CHECKS.md` there lists which rule each check covers and which failed.
- **Examiner configuration:** its instructions are in `examineOnce` (`src/gen/build.mjs`) and its models in `freeChain` (`src/infra.mjs`). It sees only the mold, must write at least two cases per rule with the exact limits, gives at most 20 cases per call, and is asked again for rules and actions that have none. Rules about scheduled jobs, retries and reply wording get no check, because `decide()` does not handle them.
- The builder's function receives the mold and nothing else. When the gate fails it is told **only the rule ids**, never a check's facts or expected answer.
- The generated app is a pure function, `decide(facts, params)`. The gate compares its exact actions and money with the checks, runs them 3 times, and rejects code that reads undeclared facts.
- Planted bugs (wrong comparisons, missing or doubled actions, wrong money) measure how strong the checks are. The result is recorded in `build/<version>.json`, not enforced.
- A failing check goes to a referee that sees the rules and both answers, not the code. A check it calls wrong is set aside (a third at most) and recorded.
- **The gate decides how a version runs:** all checks pass → the code decides (`code`); 60% or more → the code decides, except under failing rules (`code+agent`); less → a model decides behind the same guards (`guarded-agent`). The release notes say which.

## The live app (`src/gen/app.mjs`, `src/app/world.mjs`)

Each delivery: look up the records → read the ticket into facts → decide → act, under guards in plain code:

- **Money comes from records.** An amount that only the customer mentions is never paid.
- **Readings must agree.** When the code would do more than ask a question, a second model reads the ticket too. If the two lead to different results a third reads, and without a majority a payout goes to a person.
- **Once per case.** Effects are keyed on the ticket and the action, not the request. The same refund asked for on a second ticket is not paid again.
- **Approvals.** Each rule uses its own channel. If two approvals apply, both are needed, and one "no" is enough to stop.
- **No false "done".** If a service refuses an action, the customer is not told it happened. A scheduled job really calls its tool or fails and is retried.
- **Trouble with the client's services.** Calls are retried after 2, 4 and 8 seconds. After that the delivery is answered as deferred and tried again for about 15 minutes, three cases at a time. A case that could not be read is never decided. All calls stop when the run ends.

## Deployment and changes (`src/gen/pipeline.mjs`)

The harness creates each product's repository, issues and commits (`src/gen/repo.mjs`); `products/<name>/TRACE.md` links each version to its issue, commit, run and models. Each product has a map of versions and a pointer to the live one. A change is parsed into new numbers and rule texts, opened as an issue, built, checked and committed. The new version starts beside the old one, its health is checked, and the pointer moves. Work in progress finishes on the old version. A ticket opened after the change's time waits for the switch. If it is not live 30 seconds before the ticket's deadline, the ticket is accepted as deferred and the new version finishes it (`deliver` in `src/harness.mjs`, `tests/change-over.mjs`). Until the evening of 19 December the wait was about one second (CLAIMS, gap 20). Both versions share one store, so a switch cannot pay twice. They run in one process, not in separate containers.

Halden Trail (Wednesday) still uses its hand-written desk in `src/app/`. Every other client goes through the path above.
