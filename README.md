# Verified Delivery Harness (halden-factory)

A delivery harness for Sim Hours (TRP2 Week 2). It implements Factory contract v1 and does the following:
- takes a client's order and asks the client's people questions;
- writes the answers into a **mold** (rules with their sources; defaults marked);
- has a builder model write the app and a different examiner model write checks the builder never sees;
- releases what the gate passes, serves the app's live traffic, and ships change orders blue-green.

How it works is in [DESIGN.md](DESIGN.md). What it does and doesn't do, with evidence for each claim, is in [CLAIMS.md](CLAIMS.md). Measured figures are in [RESULTS.md](RESULTS.md).

## Start it

Requirements: Node 24 or later. There are no npm dependencies.

**On a laptop, through the Sim Hours relay** (how the ranked runs were made):
```
cp .env.example .env      # set SIMHOURS_RELAY_KEY, GEMINI_API_KEY, NVIDIA_API_KEY (OPENROUTER_API_KEY is optional)
npm start                 # connects out to the relay; stop with `npm run stop` (it drains in-flight work)
```

**As a container image** (optional: the sandbox run was dropped this week, and the image was last tested on 17 December) (an MCP server over HTTPS on `$PORT`):
```
docker build --platform linux/amd64 -t halden-factory .
docker run -p 8080:8080 -e PORT=8080 \
  -e SIMHOURS_MODEL_OPENAI_BASE_URL=... -e SIMHOURS_MODEL_API_KEY=... -e SIMHOURS_BUDGET_USD=... \
  -e SIMHOURS_GIT_REMOTE=... -e SIMHOURS_WORKDIR=/work halden-factory
```
In the sandbox:
- Models are reached only through the sandbox's model service. The harness lists its models and picks the main, alt (examiner) and strong routes.
- Product repos and checks repos are pushed to `SIMHOURS_GIT_REMOTE`.
- Working files go under `SIMHOURS_WORKDIR`.
- Model calls stop at 90% of `SIMHOURS_BUDGET_USD`, or when a `KILL` file appears in the data folder.

## Tests

```
npm test                      # policy tests for the Halden desk (E1–E10, boundaries, change order)
npm run e2e                   # Halden rehearsal against tests/fake-world.mjs: order → shift → approvals → change → re-sends
npm run e2e:nollm             # the same with models switched off (keyword reader)
npm run e2e:relay             # through a fake relay, models switched off (LLM_OFF=0 uses them)
npm run test:resume           # a delivery cut off by a restart finishes once
npm run test:connection       # an order survives dropped connections; a second run of the same scenario starts clean
npm run test:changeover       # tickets that arrive while a change is being shipped follow the new rules
npm run test:gen              # the generic gate and app with scripted models: wrong actions, wrong money, approvals, restarts (free, repeatable)
npm run e2e:generic           # generic path, real models: an unseen client (tests/fake-client.mjs, "Kestrel Fitness")
npm run e2e:clinic            # generic path, real models: a client with no money at all (tests/fake-clinic.mjs, a vet's appointment desk)
npm run e2e:boxes             # generic path, real models: an invented meal-box client (tests/fake-boxes.mjs): cut-off hours, two requests in one message, teams to tell
node tests/container-e2e.mjs  # the Docker image: signed calls and webhooks over HTTPS
node scripts/check-figures.mjs # recomputes the main figures in RESULTS.md from the ledger, the deliveries and the logs
npm run trace -- <id>         # follow one delivery or order through every step
```

## The records in this repository

| Path | What it is | Made by |
|---|---|---|
| `ledger/<run>.csv` | every model call and stage run: product, order, stage, harness, model, tokens, cost, time, outcome, commit, run | `scripts/export.mjs` from the run database |
| `conversations/` | every question asked during discovery, and the reply | `scripts/export.mjs` |
| `deliveries/<run>.csv` | every delivery: request id, kind, version that served it, status, time to answer | `scripts/export.mjs` |
| `molds/` | the rules of every released version, with who said each one | `scripts/export.mjs` |
| `products/<name>/` | a copy of what the product and checks repositories hold: mold, checks, gate record, issues, commits; `TRACE.md` links them and `CHECKS.md` shows which rule each check covers | `scripts/export-products.mjs` |
| `RELEASES.md` | every release: product, version, commit, time, run, gate | `scripts/export.mjs` |
| `RESULTS.figures.md` | per-stage, per-change and per-delivery cost and time; model calls by outcome | `scripts/export.mjs` |
| `evidence/` | rehearsal logs, test logs, the builder benchmark, service errors per minute, scores | the tests and scripts named in each file |
| `RESULTS.md`, `CLAIMS.md` | what the figures mean; claims with their evidence and the known gaps | written by hand, citing the files above |

Product repositories (one per client, plus a `-checks` repository holding the examiner's checks) are created by the harness during a run (`src/gen/repo.mjs`). The commits are made by the bot identity `halden-factory-bot`, and each names its issue and its run. In the graded runs the repositories and issues were opened through the GitHub CLI signed in as the trainee, so GitHub shows that account as their creator. With `HARNESS_GH_TOKEN` the harness's own account creates them, as in the [rehearsal of 20 December](https://github.com/halden-factory-bot/kestrel-fitness-estrel01) ([CLAIMS.md](CLAIMS.md), gap 21).

## Registered harnesses and models

| Harness | Runs | Models used |
|---|---|---|
| `halden` endpoint (relay), this repository on a laptop | Halden Trail | Gemini 3.1 Flash-Lite; NVIDIA Nemotron 3.5 Lightning 30B as fallback |
| `tenx` endpoint (relay), the same code | Larkspur Pantry, run 01a28e70 | Claude Sonnet 5.5, GPT-6.1 Terra and Claude Haiku 5.5 through OpenRouter until its $3 credit ran out; then Gemini Flash-Lite and Nemotron |
| `halden1` endpoint, the same code | Larkspur Pantry, runs 01a29022, 01a2915e and 01a29180 | free models only, in the order given in [DESIGN.md](DESIGN.md) |

The models each run really used are counted in [RESULTS.figures.md](RESULTS.figures.md).

## Credits

- Built on Node 24 built-ins only: `node:sqlite`, `fetch`, `node:test` and `node:crypto`. No third-party packages.
- Model providers: Google Gemini API and NVIDIA API Catalog on free tiers, and OpenRouter with a $3 credit.
- The code was written with an AI coding agent (Claude Code) and checked by running the tests above.
- Classmates' notes in the cohort Slack about relay timeouts and model rate limits shaped the reply-before-ack and fallback designs.
