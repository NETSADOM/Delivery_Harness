# Design

The harness takes a client's order through Sim Hours' Factory contract v1, interviews the client's people, writes their answers into a **mold** (the rules, each with its source), has one model write the app and another write checks, releases only what the gate allows, serves the live traffic, and ships changes while traffic continues. Node 24, no npm packages, state in SQLite.

## Front door (`src/harness.mjs`, `src/relay.mjs`, `src/http.mjs`)

The four contract tools are written once and reached by relay (how every ranked run was made) or HTTPS. `submit_order` answers at once and works in the background. `deliver` is keyed on `request_id`: a repeat returns the stored first answer.

## Discovery and the mold (`src/discovery.mjs`, `src/gen/mold.mjs`)

1. Read the brief and the policy pages, and list the client's tools.
2. Interview everybody **in rounds** (up to 8, at most 60 questions per order). Each round, a model sees all the answers so far and writes short questions on one topic each. Everybody is asked about approvals. This replaced one long list written in advance, which spent questions on people who could not answer them.
3. Write `mold.json`: parameters in cents, rules, approvals with their own channels, hand-offs, and the facts each rule needs. Each rule names the person and quote it came from; `conversations/` ends with a table that links each rule to its question. Nothing checks that the quote supports the whole rule (CLAIMS, gap 33). Anything nobody said is marked as a default, with a reason.
4. If someone offered a topic ("I can tell you about pauses") and nobody asked about it, plain code asks (`openTopics`).
5. Two more passes look for missing facts and for rules nobody stated, and a few follow-up questions are asked. A rule told twice is kept once (`sameRule`).

## Stages and routing (`src/gen/build.mjs`, `src/infra.mjs`)

| Stage | First choice on free models | With OpenRouter credit (Friday run 2) | Why |
|---|---|---|---|
| Mold, code, change plan | Gemini 3.7, 3.5 and 3.6 Flash (about 20 calls a day each), then Laguna XS 2.1 | Claude Sonnet 5.5 | Runs a few times per order, and an error here breaks everything after it. Once the Gemini day is used up, Laguna is the only free NVIDIA model we tried that returned working code in time |
| Checks (examiner) | Gemini 3 Flash preview, 3.6 and 3.5 Flash, then Nemotron Super 120B | GPT-6.1 Terra | Must not be the model that wrote the code |
| Referee, audits | Nemotron Super 120B, then Qwen4 35B | Claude Sonnet 5.5 | Not the builder. When it also examined, examiner and referee are the same model (CLAIMS, gap 4) |
| Reading a ticket | Laguna XS 2.1; second opinion Nemotron Super, third Nemotron Lightning | Claude Sonnet 5.5 | Wrong facts make right code wrong, so the readers are different models with separate limits |
| Looking up, wording | Nemotron Lightning 30B | Claude Haiku 5.5 | Many calls, low risk; plain code checks the result |
| Gate, planted bugs, deploy, guards | none | none | Plain code, so repeatable |

Each free model has its own daily limit, so work is spread over several and a model whose day is used up is skipped. Calls to one model are spaced out to stay under its per-minute limit. A live call waits 15 seconds at most, and a model that gave no answer in time is asked last for five minutes. The benchmark behind the choice is in `evidence/builder-benchmark/`. Every model call is a `ledger` row with stage, model, tokens, cost, time, outcome and commit. Model calls stop at 90% of the budget or when a `KILL` file appears.

## Where the checks live, and how the builder is kept from them

- The examiner writes its checks from the mold, into a **separate repository** (`<product>-checks`). After a run they are copied here: `products/<name>/checks-<version>.json`, and `CHECKS.md` there lists which rule each check covers and which failed.
- **Examiner configuration:** its instructions are in `examineOnce` (`src/gen/build.mjs`) and its models in `freeChain` (`src/infra.mjs`). It sees only the mold, must write at least two cases per rule with the exact limits, gives at most 20 cases per call, and is asked again for rules and actions that have none. Rules about scheduled jobs, retries and reply wording get no check, because `decide()` does not handle them.
- The builder's function receives the mold and nothing else. When the gate fails it is told **only the rule ids**, never a check's facts or expected answer.
- The generated app is a pure function, `decide(facts, params)`. The gate compares its exact actions and money with the checks, runs them 3 times, and rejects code that reads undeclared facts.
- Planted bugs (wrong comparisons, missing or doubled actions, wrong money) measure how strong the checks are. The result is recorded in `build/<version>.json`, not enforced.
- A failing check goes to a referee that sees the rules and both answers, not the code. A check it calls wrong is set aside (a third at most) and recorded.
- **The gate decides how a version runs:** all checks pass → the code decides (`code`); 50% or more (60% until 20 December) → the code decides, except for the kinds of request a failing rule failed on (`code+agent`); less → a model decides behind the same guards (`guarded-agent`). The release notes say which.

## The live app (`src/gen/app.mjs`, `src/app/world.mjs`)

Each delivery: look up the records → read the ticket into facts → decide → act, under guards in plain code:

- **Money comes from records.** The reader names the items and the problem; code adds up their prices from the records. An amount that only the customer mentions is never paid. Without a price the case goes to a person.
- **Payments are planned by code.** A model may word a reply or a message to staff, but the payment call and its approval come from the decision.
- **Work is reused.** A message identical to an earlier one, apart from its own ids, reuses that reading and plan (`src/gen/reuse.mjs`). The decision is still made again from this case's records.
- **Every customer is answered,** and a reply that says something is done while it waits for approval is corrected.
- **Readings must agree.** When the code would do more than ask a question, a second model reads the ticket too. If the two lead to different results a third reads, and without a majority a payout goes to a person.
- **Once per case.** Effects are keyed on the ticket and the action, not the request. The same refund asked for on a second ticket is not paid again.
- **Approvals.** Each rule uses its own channel. If two approvals apply, both are needed, and one "no" is enough to stop. When a rule wants an approval for a whole group of customers, plain code adds it from the customer's id or a fact about the customer, whoever made the decision (since the last graded run, CLAIMS, gap 48).
- **No refusal in the dark.** When the backup model refuses a change but the id its tool needs, or the new address, is not known, plain code asks the customer for it (since the last graded run, CLAIMS, gap 49). A refusal as too late is compared with the dates, and goes to a person when they contradict it (gap 53). A refusal for want of a photo becomes the question when the rule says to ask (gap 54). A refusal because the customer would like something else than the rule gives is decided again, or goes to a person (gap 55).
- **Only an address is stored as an address.** Text that is plainly something else is not stored; the customer is asked (gap 50).
- **No false "done".** If a service refuses an action, the customer is not told it happened. A scheduled job really calls its tool or fails and is retried.
- **Trouble with the client's services.** Calls are retried after 2, 4 and 8 seconds. After that the delivery is answered as deferred and tried again for about 15 minutes, three cases at a time. A case that could not be read is never decided. All calls stop when the run ends.

## Deployment and changes (`src/gen/pipeline.mjs`)

The harness creates each product's repository, issues and commits (`src/gen/repo.mjs`). Commits carry the bot identity `halden-factory-bot`; the repositories and issues of the graded runs were opened with the trainee's GitHub account, and are opened with the harness's own account when `HARNESS_GH_TOKEN` is set (CLAIMS, gap 21); `products/<name>/TRACE.md` links each version to its issue, commit, run and models. Each product has a map of versions and a pointer to the live one. A change is parsed into new numbers and rule texts, opened as an issue, built, checked and committed. The builder starts from the released code, and the changed rules are also checked on their own. A number in the change that is not in the client's words is read again, and a change nobody could read is not shipped. The new version starts beside the old one, its health is checked, and only then the pointer moves. A version that is not healthy within five minutes is refused and the old one stays (since the last graded run, CLAIMS, gap 44). Work in progress finishes on the old version. A ticket opened after the change's time waits for the switch. If it is not live 30 seconds before the ticket's deadline, the ticket is accepted as deferred, without a version, and the new version finishes it and is recorded then (CLAIMS, gap 45; `deliver` in `src/harness.mjs`, `tests/change-over.mjs`). Until the evening of 19 December the wait was about one second (CLAIMS, gap 20). Both versions share one store, so a switch cannot pay twice. They run in one process, not in separate containers.

Halden Trail (Wednesday) still uses its hand-written desk in `src/app/`. Every other client goes through the path above.
