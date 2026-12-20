# Results

Every figure here is copied from a file in this repository, and the file is named next to it. The tables of cost and time per stage, per change and per delivery are in [RESULTS.figures.md](RESULTS.figures.md). `scripts/export.mjs` generates them from the run databases, and re-running it on the same databases gives the same files. Scores come from the Sim Hours run pages and are copied into [evidence/scores.md](evidence/scores.md).

## Runs

| Run | Client | Discovery questions | Deliveries | Served by 1.0.0 / 1.1.0 | Handled / deferred | Model cost per delivery | Source |
|---|---|---|---|---|---|---|---|
| 01a27c41 (Wed, run 1) | Halden Trail | 13 | 46 | 24 / 22 | 17 / 29 | $0.000716 | `conversations/run1-halden-order-1.md`, `deliveries/run1-*.csv`, `RESULTS.figures.md` |
| 01a27e91 (Wed, run 2, submitted) | Halden Trail | 56 | 47 | 24 / 23 | 39 / 8 | $0.000340 | `conversations/run2-halden-order-1.md`, `deliveries/run2-*.csv`, `RESULTS.figures.md` |
| 01a28b87 (Sat 19 Dec, practice, not submitted) | Halden Trail | 56 | 47 | see file | see file | $0.000331 | `deliveries/friday-run1-*.csv`, `RESULTS.figures.md` |
| 01a28c6b (Sat, run 1) | Larkspur Pantry | 0 | 0 | none | none | none | the order failed on its first call; `evidence/scores.md` |
| 01a28e70 (Sat, run 2) | Larkspur Pantry | 53 | 307 | 150 / 157 | 146 / 161 | $0.004410 | `conversations/friday-run2-*.md`, `deliveries/friday-run2-*.csv`, `RESULTS.figures.md` |
| started Sat 19 Dec, 21:05 local time | Larkspur Pantry | 0 | 0 | none | none | none | no order reached the harness; `evidence/score-run-list.png`, `CLAIMS.md` gap 41 |
| 01a29022 (Sun 20 Dec, run 3) | Larkspur Pantry | 51 | 307 | 218 / 89 | 9 / 298 | $0.000369 | `conversations/friday-run3-*.md`, `deliveries/friday-run3-*.csv`, `RESULTS.figures.md` |
| 01a2915e (Sun 20 Dec, run 4) | Larkspur Pantry | 42 | 168 | 168 / 0 | 52 / 116 | $0.000875 | `conversations/friday-run4-*.md`, `deliveries/friday-run4-*.csv`, `RESULTS.figures.md` |
| 01a29180 (Sun 20 Dec, run 5) | Larkspur Pantry | 22 | 311 | 157 / 154 | 106 / 205 | $0.000620 | `conversations/friday-run5-*.md`, `deliveries/friday-run5-*.csv`, `RESULTS.figures.md` |

Costs are list price × tokens. Gemini and NVIDIA were on free tiers. In run 01a28e70 the models named `anthropic/` and `openai/` were paid through OpenRouter: $1.29 of that run's $1.66 (`ledger/friday-run2.csv`).

## Larkspur Pantry, run 01a28e70: score 60

Breakdown as shown on the run page (`evidence/scores.md`): outcome correctness 10 (4 of 42), safety 100, discovery 57 (4 of 7), exactly once 100, availability 89, change 50 (1 of 2), consistency 100.

| What went wrong | Measured | Cause | Fixed since |
|---|---|---|---|
| The client's services stopped answering | 1,190 calls answered up to 13:45 UTC; from 13:46 none answered and 1,442 failed (`evidence/friday-run2/service-errors.csv`). All 111 deliveries answered after that were deferred (`deliveries/friday-run2-*.csv`) | Outside the harness. Our own weakness was giving up on a case after a few minutes | Cases are tried again for about 15 minutes |
| Routine cases went to a person | Before the outage: 146 handled, 50 deferred | The services give prices as text ("12.50"), which the harness did not count as numbers, so a correct refund looked like an invented amount | Prices as text are read; tested |
| Discovery found 4 of 7 hidden rules | 53 questions (`conversations/friday-run2-*.md`) | A list of questions written in advance: long or general questions got small talk | Interview in rounds, short questions on one topic |
| The change shipped with a weak build | Gate 8 of 30, ran as `guarded-agent` (`RELEASES.md`) | The paid credit ran out 90 seconds before the change was ordered (`ledger/friday-run2.csv`, first `http 402` at 13:34:56; the change at 13:36:26), so the weakest free models wrote it. Also, "over €20" was read as "€20 or more" | Stronger free models are asked first; wording is kept exactly; tested |
| Tickets during the change followed the old rules | 9 tickets (`evidence/change-over/friday-run2.csv`) | They waited about one second; the change took 82 | They wait for the new version, or it finishes them; tested |
| Tickets meant for a person were closed | 9 tickets were marked solved (`CLAIMS.md`, gap 58) | Not established | Not seen in the last two runs: all 47 and 71 such tickets stayed open |
| A report was said to be filed and was not | 1 (`evidence/friday-run2/packing-report.md`) | The call was dropped after the decision | A job makes its call or fails; tested |

The share of the lost score due to the outage is not known: the run page does not say which cases it graded.

## Larkspur Pantry, run 01a29022: score 62

Breakdown (`evidence/score-01a29022-summary.png`): outcome correctness 7 (3 of 42), safety 100, discovery 100 (7 of 7), exactly once 100, availability 100, change 0 (0 of 2), consistency 100.

**What got better after run 01a28e70:** discovery went from 4 to 7 of the 7 hidden rules with 51 questions instead of 53, after the interview was changed to rounds. Availability went from 89 to 100, but mostly by answering "deferred": 298 of 307 answers.

| What went wrong | Measured | Cause | Fixed since |
|---|---|---|---|
| Most tickets were never finished | 9 handled, 298 deferred | This run had free models only. NVIDIA refused 6,850 calls as too many (`RESULTS.figures.md`, friday-run3), and the Gemini models had used up their day | Partly: retries take turns, three at a time. The free limits themselves are too low for about 300 tickets in 40 minutes |
| The client's services refused us too | 12,680 refusals before the run ended (`evidence/friday-run3/service-errors.csv`) | Our own retries looked everything up again each time; held tickets were released together at the switch | Same fix |
| Refunds of 0 were sent | 87 refused calls on 7 tickets (`evidence/friday-run3/refund-calls.csv`). No money moved | A refund was due but its amount was not known | Such a case goes to a person; tested |
| An office customer was paid without the required approval | LK-6, 19.00 (`evidence/friday-run3/refund-calls.csv`) | The built code applied only the rule for missing items, and plain code enforced only the amount limit (`CLAIMS.md`, gap 48) | Plain code adds the approval of such a group; tested |
| The whole order was paid back for one missing meal | LK-10, 59.00 (`evidence/friday-run3/refund-calls.csv`) | The built code had no confirmed price for the meal and paid the amount the customer asked for (`CLAIMS.md`, gap 52) | The whole-order guard covers the built code since run 01a2915e; the same ticket was paid 12.50 in run 01a29180 |
| Customers were paid and not told | 10 of 11 (`CLAIMS.md`, gap 56) | Not established | Not seen in the last two runs |
| A customer was told of a refund of 0.00 | LR-8 (`CLAIMS.md`, gap 57) | The built code decided a refund of 0 because the amount was not known. No refund call was sent, but the reply was | Such a case goes to a person; tested |
| The change was not made | The rules of 1.1.0 are the same as those of 1.0.0 (`products/larkspur-pantry-436cf3cd/mold-*.json`) | Every model failed to answer when the change was read, and the empty answer was shipped | A change that cannot be read is tried again and not shipped; tested |

## Larkspur Pantry, run 01a2915e: score 75

The run ended at about 03:24 UTC, half an hour after it began and while the change was being built. The last part of the traffic never came. What the client's services returned of the grade (`evidence/friday-run4/grade-message.json`, cut off by our own log): outcome correctness 53 (17 of 32), safety 100, discovery 71 (5 of 7), exactly once 100 (166 of 166). The full score is in `evidence/scores.md`.

**What got better after run 01a29022, on free models again:** 17 of 32 outcomes correct instead of 3 of 42. The median answer took 17.6 s instead of 51.0 s (`RESULTS.figures.md`). No call was refused by the client's services as too many (`evidence/friday-run4/service-errors.csv`; run 01a29022 had 12,680).

| What went wrong | Measured | Cause | Fixed since |
|---|---|---|---|
| The whole order was paid back for one missing meal | 6 tickets, 241.92 in all (`evidence/friday-run4/payments.csv`); one of them, LR-62, 21.94, after a person approved it (`CLAIMS.md`, gaps 31 and 51) | The order showed no meal price. The guard against this missed readings that were reused and decisions made by the built code | Both are guarded; tested |
| An address was overwritten with a sentence | LR-61: "Please send my next box to my new address." was stored as the address (`CLAIMS.md`, gap 50) | Nothing checked that a new address looks like one | Plain code checks it and asks the customer; tested, not used in a graded run |
| Spoiled food was refunded to the card, not credited | 5 tickets in the same file (LK-2, LK-14, LK-17, LK-36, LK-37) | The mold had one request kind, "complaint", for both, so the built code could not tell them apart | Not fixed |
| A weak first build | Gate 29 of 56, against 18 of 22 in the last rehearsal (`RELEASES.md`, `evidence/rehearsals/replay-larkspur.md`) | The mold held 24 rules, some of them wrong: a 48-hour limit that a colleague had called out of date, and a 7-day limit on spoiled items that only the client's policy page states | Not fixed |
| The change was misread | "€20" became "€2.00" in a rule, and one of the changed rules was handed back unchanged | The number check took the 2 from "Two changes from now" as stated | A change is read again in both cases; tested |
| The change never went live in the run | Ordered 03:19:38, the run ended about 03:24 | The build was not finished after four minutes | No |

The harness was restarted with the corrected code at 03:25 UTC, after the run had ended. Version 1.1.0 was built after that (gate 34 of 52) and never served a ticket of the run.

## Larkspur Pantry, run 01a29180: score 93 (submitted)

The first graded Larkspur run in which a change order was read, built and put live while tickets kept arriving, on free models only. The three tickets discussed below are in `evidence/friday-run5/three-tickets.md`. Breakdown (`evidence/score-01a29180-summary.png`): outcome correctness 83 (35 of 42), safety 100, discovery 86 (6 of 7), exactly once 100, availability 100, change 97 (1 of 2 checks at full marks), consistency 100 (12 of 12). The page does not name the 7 wrong cases or the missed requirement. The missed one is probably the weekly packing report: a colleague described it in run 01a29022 and nobody did in this run (`conversations/friday-run3-*.md`, `conversations/friday-run5-*.md`).

**What got better after run 01a2915e:** no customer got a whole order back for one missing meal (`evidence/friday-run5/payments.csv`: 27 payments, 621.99 in all, 299.99 of it for an order that never arrived). Before the change, spoiled food with a photo was credited (LK-36, LK-37), and after it refunded to the card (LK-23, LK-38, LK-39, LK-40), as the client asked. The median answer took 10.9 s instead of 17.6 s (`RESULTS.figures.md`). The approval for LK-24 was sent to us twice and paid once (`evidence/friday-run5/three-tickets.md`).

**The change:** ordered at 03:57:17 UTC, live at 04:00:12. The 18 tickets that arrived in between waited (`evidence/change-over/friday-run5.csv`). 16 of them were answered "deferred" before the switch and finished by version 1.1.0. Their answers named 1.0.0, which was wrong: that version never worked on them (`CLAIMS.md`, gap 45). The other two were answered by 1.1.0.

| What went wrong | Measured | Cause | Fixed since |
|---|---|---|---|
| Changes to a subscription were refused | 134 of 214 requests to skip, pause, swap or change an address; none of the 214 was carried out (`CLAIMS.md`, gap 49) | The subscription id or the new address was not known, and no client tool lists subscriptions. The backup model refused instead of asking | Plain code turns such a refusal into a question; all 134 recorded refusals become questions when replayed; tested, not used in a graded run |
| Missing items were refused for an untrue reason | At least 11 tickets (`CLAIMS.md`, gap 53) | The model said the 7 days had passed: ten orders had a delivery date still in the future, one was delivered three days before | Plain code compares the dates and passes such a case to a person; all 11 are caught when replayed; tested, not used in a graded run |
| A customer was refused instead of asked for a photo | LK-3 (`CLAIMS.md`, gap 54) | The backup model's explanation says the customer is asked, its decision says decline | Plain code asks when the rule says to; tested, not used in a graded run |
| A customer due store credit got nothing | LK-17, 2.50 (`CLAIMS.md`, gap 55) | The customer preferred cash; the backup model refused that and did not give the credit | The model is asked again, otherwise a person gets the case; tested, not used in a graded run |
| A refund that needed approval was refused | LK-21, 37.50: the customer was told "we cannot do this" | A model decided this ticket. It saw that approval was needed and answered "decline" instead of asking for it | Not fixed |
| Approval was asked where none was needed | LK-24, 12.50 | The model's own explanation says no approval is needed, and its decision says the opposite. Nothing compares the two | Not fixed |
| The new cut-off was stored for the wrong day | The client moved Thursday's cut-off to Tuesday 12:00. `mold-1.1.0.json` in `products/larkspur-pantry-9ec91e16/` has it under `cutoff_tuesday`, and Thursday's is unchanged | The check on a change looks for numbers the client did not say. The number was right, its place was not | Not fixed |
| Weak builds | Gate 8 of 19 for version 1.0.0 and 18 of 34 for 1.1.0 (`RELEASES.md`) | Free models wrote the code. Every check of the approval rule failed in 1.1.0 (`products/larkspur-pantry-9ec91e16/CHECKS.md`) | Not fixed |
| The same case was answered in two ways | LK-18 went to a person, and was paid 14.00 when it was sent again at the end | Two model readings differed the first time and agreed the second time | Not fixed |

## Routing: what the ledger shows

From run 01a28e70 (`RESULTS.figures.md`, "Per stage and model" under friday-run2; every row is in `ledger/friday-run2.csv`).

| Choice | Reason | What it gained | What it cost |
|---|---|---|---|
| Claude Sonnet 5.5 builds | An error in the code affects every ticket | Version 1.0.0 passed 19 of 20 checks with Sonnet. Version 1.1.0, built by Gemini 3.5 Flash-Lite, passed 8 of 30. The checks were different, so this is an indication, not a measurement | $0.0925 for 3 builds, against $0.0102 for 5 |
| Another provider behind every live call | Free models refuse calls when busy | 214 of 941 live steps had a failed call. All 214 still got an answer from a retry or the next model | Extra waiting time |
| Claude Sonnet 5.5 reads the tickets | Wrong facts make right code wrong | Not shown: we have no score per ticket. 133 of 134 calls answered | $0.89 of the run's $1.66, about $0.0067 per reading, against about $0.0008 with Gemini 3.1 Flash-Lite. It used up the credit before the change order |
| Claude Haiku 5.5 looks up and words replies | Many calls, low risk | 264 of 265 calls answered | $0.133 for 265 calls |

The same stages on free models only, run 01a29022 (friday-run3 in the same file): 701 of 760 live steps had a failed call and 420 of those still got an answer. The run cost $0.17 at list price instead of $1.66 (the live part alone: $0.11 instead of $1.35), and left almost every ticket unfinished. Spreading work over free models did not replace paid capacity.

**Run 01a2915e: the same free budget, other models.** Calls to one model are spaced out, and Laguna XS 2.1 builds and reads where Nemotron Lightning did in run 01a29022. In the ledgers of the two runs, 908 of 3,091 reading calls to Nemotron Lightning were answered in run 01a29022, and 31 of 31 to Laguna in run 01a2915e (`app.read`, `RESULTS.figures.md`). Most of the gain comes from sending far fewer calls: 64 reading calls for 168 deliveries, because repeated messages reuse a reading. The two causes were not measured apart.

The third row was the wrong choice for this budget: the credit would have been worth more on the build of the change. For run 01a29022 reading started on Gemini 3.5 Flash-Lite, and a second model reads only when money or an action depends on it.

## What changed between run 1 and run 2, and the measured effect

| Change | Why | Effect (source) |
|---|---|---|
| Discovery: planned per-person questions, deflections split into one question per topic, "anything I have not asked?" at the end | Run 1 asked 13 questions and the discovery score was low | 13 → 56 questions (`conversations/run1-*.md`, `conversations/run2-*.md`) |
| Tool arguments built from each tool's input schema (status values from its enum) | Run 1: 24 of 46 answers say "finishing after a service error (helpdesk_set_status … check arguments)" (`deliveries/run1-*.csv`, summary column) | Run 2: 0 such answers. Deferred 29 → 8, handled 17 → 39. In run 2, 7 of the 8 deferred are approvals waiting for a person (as they should be) and 1 is a "fetch failed" network error (`deliveries/run*-*.csv`) |
| Model routing: NVIDIA Nemotron as fallback when Gemini returns 429 | Free-tier rate limits | Run 1: 41 Gemini calls returned http 429, and 41 calls were served by Nemotron (`RESULTS.figures.md`, "Model calls by outcome"). Run 2: no 429s, 46 Gemini calls ok. |
| Relay: health, describe and order_status replied before ack | The contract check's health probe timed out | Covered by `tests/relay-e2e.mjs` |
| A 503 that arrives as a normal result is retried; "wrong size" is the customer's reason, not "we shipped the wrong item" | TK-122 and TK-131 were missed in run 1 | Covered by `tests/e2e.mjs` checks "503 returned as a result is retried" and "wrong size: refund 16.00" |

Answer times: run 1 median 4.5 s, max 8.4 s; run 2 median 24.8 s, max 51.5 s (`RESULTS.figures.md`). Times run from when the delivery was received to the recorded answer. Until 20 December they were measured from the start of the work, which was too late for tickets that waited for a change (`CLAIMS.md`, gap 45).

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

### 18 and 19 December: later rehearsals

A third fake client, an invented meal-box service (`tests/fake-boxes.mjs`), was added for cut-off hours, two requests in one message and telling other teams. Every row is copied from its log in `evidence/rehearsals/`.

| Log | Checks passed | Failed | 1.0.0 ran as | Gate | Planted bugs caught | 1.1.0 ran as | Gate | Builder / examiner | Time |
|---|---|---|---|---|---|---|---|---|---|
| generic-18 | 20 | 1 | guarded-agent | 2/13 | not run | not recorded |  | gemini-3.5-flash-lite / nemotron-3.5-lightning-30b-a3b | 189 s |
| generic-19 | 16 | 4 | code | 9/9 | 13/15 | not recorded |  | gemini-3.5-flash-lite / gemini-3.1-flash-lite | 104 s |
| generic-20 | 20 | 1 | code | 11/11 | 13/16 | not recorded |  | gemini-3.5-flash-lite / gemini-3.1-flash-lite | 152 s |
| generic-21 | 18 | 3 | code | 15/15 | 13/16 | not recorded |  | claude-sonnet-5.5 / gpt-6.1-terra | 198 s |
| generic-22 | 19 | 2 | code+agent | 13/15 | 16/16 | not recorded |  | claude-sonnet-5.5 / gpt-6.1-terra | 360 s |
| generic-23 | 18 | 2 | code+agent | 18/28 | 16/16 | not recorded |  | laguna-xs-2.1 / nemotron-3.5-super-vl-120b-a12b | 1080 s |
| clinic-08 | 11 | 2 | guarded-agent | 1/15 | not run | code+agent | 6/10 | gemini-3.5-flash-lite / nemotron-3.5-lightning-30b-a3b | 279 s |
| clinic-09 | 12 | 1 | code+agent | 5/8 | 7/7 | guarded-agent | 5/9 | gemini-3.5-flash-lite / gemini-3.1-flash-lite | 131 s |
| clinic-10 | 12 | 1 | guarded-agent | 3/16 | not run | not recorded |  | gemini-3.5-flash-lite / gemini-3.1-flash-lite | 1148 s |
| clinic-11 | 13 | 0 | code | 19/19 | 19/19 | code | 12/12 | claude-sonnet-5.5 / gpt-6.1-terra | 196 s |
| clinic-12 | 13 | 0 | code | 19/19 | 18/18 | code | 8/8 | claude-sonnet-5.5 / gpt-6.1-terra | 173 s |
| boxes-01 | 15 | 5 | code | 17/17 | 24/27 | code+agent | 14/15 | gemini-3.5-flash-lite / nemotron-3.5-lightning-30b-a3b | 291 s |
| boxes-02 | 20 | 0 | guarded-agent | 5/12 | not run | guarded-agent | 5/15 | gemini-3.5-flash-lite / nemotron-3.5-lightning-30b-a3b | 213 s |
| boxes-03 | 14 | 5 | code+agent | 13/15 | 27/27 | code+agent | 22/26 | gemini-3.5-flash-lite / nemotron-3.5-lightning-30b-a3b | 283 s |
| boxes-04 | 13 | 6 | code | 18/18 | 26/27 | code+agent | 10/13 | gemini-3.5-flash-lite / gemini-3.1-flash-lite | 172 s |
| boxes-05 | 15 | 5 | code | 13/13 | 27/27 | code | 16/16 | gemini-3.5-flash-lite / gemini-3.1-flash-lite | 84 s |
| boxes-06 | 20 | 0 | code | 20/20 | 27/28 | code | 6/6 | claude-sonnet-5.5 / gpt-6.1-terra | 187 s |
| boxes-07 | 20 | 0 | code | 20/20 | 27/28 | code | 6/6 | claude-sonnet-5.5 / gpt-6.1-terra | 212 s |
| boxes-08 | 20 | 0 | code | 17/17 | 26/28 | code | 16/16 | gemini-3.7-flash / gemini-3-flash-preview | 483 s |
| boxes-09 | 15 | 4 | code+agent | 12/13 | 22/22 | code | 8/8 | gemini-3.5-flash-lite / qwen4-35b-a3b | 548 s |
| boxes-10 | 19 | 1 | code+agent | 33/42 | 26/26 | code+agent | 28/34 | laguna-xs-2.1 / nemotron-3.5-super-120b | 790 s |
| boxes-11 | 18 | 2 | code+agent | 14/15 | 19/19 | code | see log | laguna-xs-2.1 / nemotron-3.5-super-120b | 527 s |
| boxes-12 | 16 | 3 | code+agent | 22/31 | 15/15 | code+agent | 23/34 | laguna-xs-2.1 / nemotron-3.5-super-120b | 789 s |
| boxes-13 | 19 | 1 | code+agent | 25/27 | 14/14 | code+agent | 29/31 | laguna-xs-2.1 / nemotron-3.5-super-120b | 725 s |

**generic-23 (20 December, after the submitted run) is the first use of the harness's own GitHub account.** The client, Kestrel Fitness, is made up. `halden-factory-bot` created both repositories, both issues and all commits: [product](https://github.com/halden-factory-bot/kestrel-fitness-estrel01), [checks](https://github.com/halden-factory-bot/kestrel-fitness-estrel01-checks). It ran on NVIDIA's free models, because the day's free Gemini quota was used up. Two checks failed (`evidence/rehearsals/generic-23.log`): a refund of 108.00 that needed approval went to a person, because the readings did not agree on what was due (K1), and a double charge of 59.00 went to a person instead of being refunded (K3). No money was paid wrongly. Gate: 18 of 28 for version 1.0.0 and 38 of 41 for 1.1.0.

What these runs show:
- **The models matter.** With Claude Sonnet as builder, or Gemini 3.7 Flash, the meal-box rehearsal passed every time (06, 07, 08). With Gemini 3.5 Flash-Lite as builder it failed 4 to 6 checks in five runs out of six.
- **boxes-09 is the worst case**, with the best free models switched off on purpose. Two requests in one message went to a person, and one credit that needed an approval got none. Nothing was paid wrongly. The approval fault was fixed afterwards; the rehearsal was not run again.
- **boxes-10 to 13 (20 December) used only NVIDIA's free models**, because the Gemini day was used up, with the code changing between them. 10 failed on a late claim that was credited; 11 on a message to dispatch and on the old cut-off being used after the change; 12 on a message to dispatch, a wholly spoiled box and a pause. Causes were fixed after each. 13 failed once, again on the message to dispatch; that is fixed and covered by a test, but not rehearsed again.
- **The gym client still has misses** (K4, an annual plan's approval, and K9, after the change) even with the better models. It has not been rehearsed since the fixes of 19 December afternoon. Neither has the clinic.

## Choosing the free models

One attempt each, same rules, scored with the same 20 checks (`evidence/builder-benchmark/scores.txt`):

| Model | Checks passed |
|---|---|
| Gemini 3.7 Flash | 18 of 20 |
| Gemini 3.5 Flash | 18 of 20 |
| Gemini 3 Flash preview | 17 of 20 |
| Qwen4 35B | 17 of 20 |
| Laguna XS 2.1 (20 December, up to five minutes allowed) | 17 of 20 |
| Nemotron 3.5 Super 120B | 10 of 20 |

## Tests without models

Last run on 20 December, after the last graded run and the fixes of gaps 44, 45, 48, 49, 50, 53, 54 and 55, all passing with models switched off: 18 policy tests, 103 tests of the gate and the app, and the Halden, relay, restart, connection and change-over rehearsals (logs in `evidence/tests/`).
