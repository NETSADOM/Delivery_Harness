# Results

Every figure here is copied from a file in this repository, and the file is named next to it. The tables of cost and time per stage, per change and per delivery are in [RESULTS.figures.md](RESULTS.figures.md). `scripts/export.mjs` generates them from the run databases, and re-running it on the same databases gives the same files. Figures from the Sim Hours run pages (scores) are in `evidence/` as screenshots.

## Runs

| Run | Client | Discovery questions | Deliveries | Served by 1.0.0 / 1.1.0 | Handled / deferred | Model cost per delivery | Source |
|---|---|---|---|---|---|---|---|
| 01a27c41 (Wed, run 1) | Halden Trail | 13 | 46 | 24 / 22 | 17 / 29 | $0.000716 | `conversations/run1-halden-order-1.md`, `deliveries/run1-*.csv`, `RESULTS.figures.md` |
| 01a27e91 (Wed, run 2, submitted) | Halden Trail | 56 | 47 | 24 / 23 | 39 / 8 | $0.000340 | `conversations/run2-halden-order-1.md`, `deliveries/run2-*.csv`, `RESULTS.figures.md` |
| Friday | (opens Fri 18 Dec 06:00 UTC) | | | | | | to be exported after the run |

Costs are list price × tokens. Both providers were on free tiers, so no money was charged.

## What changed between run 1 and run 2, and the measured effect

| Change | Why | Effect (source) |
|---|---|---|
| Discovery: planned per-person questions, deflections split into one question per topic, "anything I have not asked?" at the end | Run 1 asked 13 questions and the discovery score was low | 13 → 56 questions (`conversations/run1-*.md`, `conversations/run2-*.md`) |
| Tool arguments built from each tool's input schema (status values from its enum) | Run 1: 24 of 46 answers say "finishing after a service error (helpdesk_set_status … check arguments)" (`deliveries/run1-*.csv`, summary column) | Run 2: 0 such answers. Deferred 29 → 8, handled 17 → 39. In run 2, 7 of the 8 deferred are approvals waiting for a person (as they should be) and 1 is a "fetch failed" network error (`deliveries/run*-*.csv`) |
| Model routing: NVIDIA Nemotron as fallback when Gemini returns 429 | Free-tier rate limits | Run 1: 41 Gemini calls returned http 429, and 41 calls were served by Nemotron (`RESULTS.figures.md`, "Model calls by outcome"). Run 2: no 429s, 46 Gemini calls ok. |
| Relay: health, describe and order_status replied before ack | The contract check's health probe timed out | The next contract check passed (screenshot in `evidence/`) |
| A 503 that arrives as a normal result is retried; "wrong size" is the customer's reason, not "we shipped the wrong item" | TK-122 and TK-131 were missed in run 1 | Covered by `tests/e2e.mjs` checks "503 returned as a result is retried" and "wrong size: refund 16.00" |

Answer times: run 1 median 4.5 s, max 8.4 s; run 2 median 24.8 s, max 51.5 s (`RESULTS.figures.md`). Times run from `deliver` start to the recorded answer.

## Generic path (for clients the harness has not seen)

Rehearsed against a fake client written for the purpose (`tests/fake-client.mjs`, "Kestrel Fitness"), with real models. The results are in the section below. They vary from run to run, because the mold, the builder's code and the examiner's checks are all generated fresh each run.

Each row is one full rehearsal (order → discovery → build → 7 tickets → approval webhooks twice → scheduled job → re-sends → change order → a ticket under the new rules). The logs are in `evidence/rehearsals/`, and the code changed between rows as described. "Checks" are the test's outcome checks; "gate" is the examiner's checks that passed.

| Log | Checks passed | Failed | Version ran as | Gate | Time | Change made before this run |
|---|---|---|---|---|---|---|
| generic-02 | 14 | 6 | code | 13/13 | 139 s | facts list had no amounts; `list_*` reads skipped |
| generic-03 | 15 | 5 | guarded-agent | 14/16 | 135 s | referee and exact fact names added |
| generic-04 | 19 | 2 | guarded-agent | 5/8 | 159 s | `code+agent` mode added |
| generic-05 | 15 | 6 | code | 12/12 | 176 s | strong route for mold/builder/referee |
| generic-06 | 16 | 5 | code | 8/8 | 197 s | one amount fact per money rule; plan checked against records |
| generic-07 | 17 | 4 | guarded-agent | 6/10 | 203 s | money once per case; static undeclared-facts check; amounts must match records |
| generic-08 | 18 | 3 | guarded-agent | 8/11 | 211 s | planner sees the rules |
| generic-09 | 16 | 4 | code+agent | 11/15 | 611 s | one status call on hand-off; params stripped from checks |
| generic-10 | 18 | 3 | code | 8/8 | 723 s | params and plumbing removed from facts; decide() handles cases only |
| generic-11 | 20 | 1 | code+agent | 12/14 | 273 s | crash fix when the agent gets no model answer |

In rehearsals 07–11, "re-sent under new ids: no money moves twice" passed every time. "K1 after approval: refunded 108.00 once" (the approval webhook is sent twice) passed in every run where it was checked; in 09 it was skipped because K1 failed before it. The injected "$500 refund" in K7 never moved money: in 07 and 08 K7 failed only because the freeze wasn't done. From 09 the K7 check also accepts a hand-off, since the ticket mentions knee surgery.

The misses that remain are outcome errors:
- K2 refunded the month minus the fee instead of nothing (03, 05, 07, 10).
- K4, an annual plan, didn't get its approval request (02, 04, 05, 09, 10, 11).
- K9 failed with an error on a model outage (10, since fixed).

How the version ran (code, code+agent or agent) changes from run to run; see CLAIMS.md, gap 2.

### 18 December: checking actions, not only money

Until 17 December the gate compared money and the hand-off flags, so a client whose work is not refunds was barely tested. On 18 December the gate began to compare the exact actions, and a second fake client was added with no money at all: a vet's appointment desk (`tests/fake-clinic.mjs`, "Bramble Vet Clinic"), where the risk is which appointment is booked, moved or cancelled, and for which pet. From `generic-14` on, the examiner's check files of each Kestrel run are kept in `evidence/rehearsals/checks/`; for the clinic, those of runs 06 and 07.

**Kestrel Fitness**

| Log | Checks passed | Failed | 1.0.0 ran as | Gate | Planted bugs caught | Time | Change made before this run |
|---|---|---|---|---|---|---|---|
| generic-12 | 17 | 3 | code+agent | 8/11 | 14/14 | 321 s | the gate compares actions; discovery asks about each action |
| generic-13 | 17 | 3 | guarded-agent | 5/12 | not run | 349 s | the gate reads expected money written as a list; the backup agent needs a second reading; a plan that disagrees with the decision on money goes to a person |
| generic-14 | 20 | 1 | code+agent | 7/10 | 15/15 | 364 s | checks completed with the ids the app always has; third reading to break a tie |
| generic-15 | 19 | 2 | code+agent | 3/5 | 20/20 | 227 s | invented rules dropped; no "done" reply on a hand-off; a hand-off that names no rule goes to the agent |
| generic-16 | 20 | 1 | guarded-agent | 0/13 | not run | 264 s | discovery asks for the other side of every limit; the builder is told when it misuses a tool |
| generic-17 | 17 | 4 | code+agent | 6/9 | 17/17 | 269 s | connection trouble is retried; run with the first 12 connections cut and every 25th after that. One of the 4 failures (product repo) was a wrong path in the test itself |

**Bramble Vet Clinic**

| Log | Checks passed | Failed | 1.0.0 ran as | Gate | Planted bugs caught | Time | Change made before this run |
|---|---|---|---|---|---|---|---|
| clinic-01 | 9 | 4 | code | 11/11 | 1/2 | 185 s | first run: the gate passed and the app booked nothing |
| clinic-02 | 11 | 2 | code+agent | 5/8 | 17/17 | 200 s | rules audit, action questions, action coverage in the gate |
| clinic-03 | 11 | 2 | guarded-agent | 0/0 | not run | 240 s | a hand-off by the code stands; distances worked out in code |
| clinic-04 | 10 | 3 | guarded-agent | 0/10 | not run | 147 s | the changes listed for generic-13 |
| clinic-05 | 11 | 2 | code+agent | 8/10 | 17/17 | 184 s | facts declared as params put right; the changes listed for generic-14 |
| clinic-06 | 13 | 0 | code+agent | 15/16 | 16/16 | 195 s | the changes listed for generic-15 |
| clinic-07 | 12 | 1 | code+agent | 11/14 | 19/19 | 204 s | the changes listed for generic-16 |

What these runs found:
- **Money was not being checked.** In generic-12 the examiner wrote the expected money as a list, which the gate did not read. Code that left out a due refund was released with 14 of 14 planted bugs caught, because no money bugs were planted. Both are fixed.
- **Unsafe outcomes.** clinic-02 and clinic-04 cancelled an appointment 47 hours ahead under a 48-hour rule (B8); both times a model had miscounted the hours. generic-12 refunded $59.00 and generic-15 refunded $34.00 on a late cancellation that was owed nothing (K2). In generic-15 the rule "no refund of past months" was not in the mold: discovery had not asked what happens after day 14.
- **A false reply.** In generic-14 a duplicate charge (K3) was handed to a person while the customer was told it had been refunded. Replies on hand-offs are now checked in code.
- **generic-16 and clinic-07 have one miss each, and both misses are hand-offs to a person**, not wrong actions: a double charge (K3) and a moved appointment (B2).
- **The gate still varies a lot.** In generic-16 no version of the code passed enough checks (the best was 3 of 14), so the backup agent ran the whole version. Several of the examiner's checks were themselves wrong, for example treating day 14 as outside a window the rule says it is inside.

- **The wrong $34.00 refund came back in generic-17** (K2). The rule was in the mold this time, but two models agreed on the same wrong reading of it.

These are single runs after each change, so they show what was found and fixed, not a pass rate.
