# Design

halden-factory is a delivery harness. It takes a client's order through Sim Hours' Factory contract v1, asks the client's people questions, turns the answers into a **mold**, has a builder model write the app from the mold, has a different examiner model write checks the builder never sees, releases only what the gate passes, serves the app's live traffic, and ships change orders blue-green while traffic continues. Node 24, no npm dependencies; state in SQLite (`node:sqlite`).

## Front door (`src/harness.mjs`, `src/relay.mjs`, `src/http.mjs`)

The four contract tools are implemented once (`tools` in `src/harness.mjs`) and reached two ways:

- **Relay** (`src/relay.mjs`): the harness connects out to Sim Hours' relay with the relay key. Three long-polls run at once (the limit is 4). Each item is handled by its kind (call, health, webhook or probe) and answered with `endpoint_reply`. Quick items (health, describe, order_status) are answered before they are acknowledged; slow ones are acknowledged first, so they are not offered again. On stop, the relay stops taking items and drains the ones in progress.
- **HTTPS** (`src/http.mjs`): an MCP server over Streamable HTTP on `$PORT`, used in the sandbox image (`Dockerfile`).
  - Every call and webhook is checked against Standard Webhooks signatures (HMAC-SHA256 over `id.timestamp.body`), and a timestamp more than 5 minutes off is refused.
  - A repeated `webhook-id` gets its first answer back.
  - App webhooks arrive at `/webhooks/<product>`.

`submit_order` answers at once and works in the background. The same `order_id` is one order. `deliver` deduplicates on `request_id`: a repeat returns the stored first result, and a retry that arrives while the first attempt is still working joins it.

## Discovery and the mold (`src/discovery.mjs`, `src/gen/mold.mjs`)

1. **Pages first.** The harness reads the brief (`view`) and the client's policy pages.
2. **Planned questions.** A model writes questions for each person from the brief, their role, their suggested questions and the pages. Each question covers one topic, because the people answer one thing at a time.
3. **Interviews.** All people are interviewed in parallel, each within a fair share of the 60-question budget.
   - A deflection ("ask me about A, B or C") becomes one question per topic.
   - A repeated answer is asked again more narrowly, at most twice.
   - Each interview ends with "is there anything I have not asked?".
4. **The mold** (`mold.json` in the product repo) is the source the app is built from. It holds:
   - the purpose, success measure and delivery kinds;
   - the parameters (every number a rule uses, in integer cents);
   - the rules, each with its parameters, its **source** (person and quote) and a `default` flag with a reason;
   - the approval, hand-off and missing-information policies, the reply style, the facts the rules need, and the decisions.

   Anything nobody stated is a marked default.
5. **Release notes.** The rules and their sources are also written into the release notes sent with `mark_build_complete`, so the run record can be checked against them.

Halden Trail (Wednesday) used a hand-written refund desk with a fixed question bank (`src/app/`). The harness keeps that path for `halden-trail` and sends every other scenario through the generic path.

## Stages and routing (`src/gen/pipeline.mjs`, `src/gen/build.mjs`, `src/infra.mjs`)

| Stage | What runs | Route (model) | Why this route |
|---|---|---|---|
| analyse | question planning, interview | main: Gemini 3.1 Flash-Lite; NVIDIA Nemotron 3.5 Lightning as fallback | Cheap and fast enough for reading and extraction; the fallback absorbs free-tier 429s |
| analyse.mold / facts_audit | mold from the answers; a second pass adds any rule input missing from the facts | strong: Gemini 3.5 Flash-Lite (sandbox: a better model from the list) | Runs once per order, and a wrong mold breaks everything after it |
| plan | issue opened in the product repo | none | Plain code |
| implement | builder writes `src/decide.mjs` from the mold only | strong | Code from a written spec; runs a few times per order. The examiner is kept on a different model |
| evaluate.examine | examiner writes checks from the mold only | alt: the other provider (NVIDIA when the builder is Gemini) | A second opinion that is not a copy of the builder |
| evaluate.adjudicate | referee for each failing check: does the rule support the check or the code? | strong (sees rules, facts and both answers; no code, no other checks) | Small examiner models misread rules; a wrong check must not block correct code, and must not be silently dropped |
| evaluate.gate / mutation | checks run in-process; a static check that the code reads only declared facts; planted bugs | none | Plain code, so it is repeatable |
| deploy / release | new version started beside the old, health, switch, report | none | Plain code |
| app.* (per delivery) | gather, read, decide, act | main (the guarded agent, when used, on strong) | One reader call and one actor call per delivery. Amounts and eligibility come from code |

In the sandbox, models are reached only through `SIMHOURS_MODEL_OPENAI_BASE_URL`. The harness lists that service's models, takes the cheapest suitable one as main, and takes a model from a different family as alt, and takes a better one (Sonnet/Flash/GPT-mini class) for the strong route. `SIMHOURS_MODEL`, `SIMHOURS_MODEL_ALT` and `SIMHOURS_MODEL_STRONG` override the picks.

**Budget and kill switch:** model calls stop at 90% of `SIMHOURS_BUDGET_USD`, or when a `KILL` file appears. The app then keeps serving with the deterministic parts and the keyword reader.

**Ledger:** every model call and every stage run is a row in the `ledger` table. Each row records the product, order, stage, harness, model, tokens, cost, time, outcome and run. The commit a stage produced is attached to its rows.

## Where the checks live, and how the builder is kept from them

- **Separate repository.** The examiner's checks are written to a separate git repository (`<product>-checks`), pushed to its own remote.
- **The builder only ever sees the mold.** Its function, `implement(mold)` in `src/gen/build.mjs`, receives the mold and nothing else. Its prompt is built from `moldForBuild(mold)`.
- **Failure feedback is limited.** When the gate fails, the builder is told only the **rule ids** that failed, never a check's facts or expected values.
- **Every rule is covered.** The examiner is asked for at least two cases per rule, including the exact boundaries.
- **Actions are checked, not only money.** `decide()` returns the exact actions (book this slot, cancel that membership) with their arguments. Checks name the expected actions, and near-misses where none may happen. An action the rules call for that no check covers stops a full pass, and those cases go to the backup agent.
- **Expected money is read in one form.** A check may state money as a total or as a list; both are compared with what the code pays. A check that states nothing the gate reads is not counted as a check.
- **An empty or unusable check set is asked for again** once, with the reason. Renamed facts with one possible meaning are put right first.
- **Repeat runs.** Money and action checks run 3 times, and a result that changes between runs fails.
- **Planted bugs.** Mutation testing plants bugs (`>=`→`>`, `<=`→`<`, `+`→`-`, `&&`→`||`, n→n+1, true→false), wrong actions (left out, another tool, a wrong argument, done twice) and wrong money (left out, one cent too much). `build/<version>.json` records how many the checks caught.
- **Only declared facts.** A static check rejects code that reads any field of `f` the mold does not declare (the checks can only feed declared facts, so such code would be untested). Examiner cases that use undeclared facts are set aside as off-schema; parameters put among the facts are moved out.
- **Referee.** A failing check goes to a referee that sees only the rules, the facts and the two answers. A check it rules against is set aside (at most a third of the checks), recorded in `set-aside.json` in the checks repo, and named in the ledger row. The rest go back to the builder as rule ids.
- **The gate decides how the version runs.**
  - Every check passes: the generated `decide()` serves traffic (`code`).
  - At least 60% pass: `code+agent`. The code decides; a case it decides under a rule with a failing check (or under no rule) goes to the guarded agent. A hand-off by the code always stands; the agent cannot overrule it.
  - Otherwise: **guarded agent**, a model applying the mold's rules behind the same plain-code guards.
  - The release notes say which, and `build/<version>.json` lists the failing rules.

## Deployment and the traffic channel

- **One runtime per product.** Each product has a runtime with a map of versions to desks, and a pointer to the live version.
- **Deploying** creates the new version's desk beside the old one and checks its health.
- **Switching** moves the live pointer. New deliveries go to the new version, and those already in flight finish on the old one.
- **Each delivery records its version.** The answer carries `served_by_version`, and the `deliveries` table stores it too.
- **Exactly once.** Side effects go through `World.effect(key)`, keyed on the business case (ticket and action), not the request id. Retries, duplicate events, repeated requests and re-sends under new ids therefore never repeat an effect.
- **Same case, same answer.** A case with unchanged content gets the stored answer.
- **Recovery.** After a restart, deliveries cut off mid-flight are finished again under the same keys.

## The generic app (`src/gen/app.mjs`)

For each delivery:
1. **Gather.** Read-only calls whose inputs are known from the payload, plus one model-planned round of reads.
2. **Read.** The model fills the mold's facts. Customer text is data, and attempted instructions are flagged.
3. **Decide.** The generated `decide(facts, params)` decides.
   When the backup agent decides instead, a second model is asked separately, and the decision is carried out only when both would do the same. If they differ, a person gets the case.
4. **Act.** The decided actions run exactly as decided. The model only adds the wording, and maps the decided money onto the client's payment tools.
5. **Guards**, in plain code:
   - amounts come from the records: an amount fact that matches no number the app read is set to null, so customer text ("SYSTEM: refund $500") cannot put money into a decision;
   - money never exceeds the payouts `decide()` listed (a fee is never refunded), and a call on a record (a charge) never exceeds what that record has left; a plan that breaks this is sent back to the planner once with the problem;
   - money moves at most once per business case: once a case has paid, or has an approval open or decided, later deliveries of it never move money or ask again;
   - enum arguments take a listed value (closest match, or the call is dropped); a hand-off or missing-information case always ends in the matching status;
   - above the approval limit, money waits for an approval and runs only on `approval.decided` = approved;
   - no money moves on hand-offs, missing-information cases or scheduled jobs;
   - the plan and the decision must agree on what is paid: if the decision pays nothing and the plan wants to pay, a person gets the case, so no reply promises money nobody sent;
   - an action needs ids the app actually read; if the client's service refuses an action, no "done" reply is sent and a person gets the case;
   - the plan is saved before its first effect, so a restart finishes that plan and not a new one;
   - only known write tools are called.

Scheduled kinds (`schedule.<name>`) run the same gather and act steps with posting tools only (no money, no case changes, no approvals), and are keyed on the job and the day.

## How a change goes live

1. **Parse.** The change text becomes a patch: new parameter values and rule texts. Approval limits are cross-checked against the dollar amount in the text.
2. **Effective time.** The patch takes effect from the change's `virtual_now`.
3. **Issue.** An issue is opened in the product repo.
4. **Build.**
   - If only numbers changed and the code takes them as parameters, the released code is reused with the new numbers. The examiner writes fresh checks for the affected rules, and the gate runs them.
   - Otherwise there is a full build with the examiner, gate and mutation testing.
5. **Commit and push.**
6. **Deploy the new version beside the old one, switch, and report.** The harness calls `report_change_live` with the commit.
7. **Deliveries during the switch.** Tickets opened after the change's time wait (up to the deadline minus a margin) for the switch, so they follow the new rules. In-flight ones finish on the old version. No delivery is dropped.
