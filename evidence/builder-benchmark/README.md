# Builder benchmark (19 December)

Each model was given the same rules (`mold.json`, from run 01a28e70) and asked once to write `decide()`. The result was scored with the examiner's 20 checks from that run (`checks.json`). The code each model wrote is here, so the scores can be computed again without calling a model. Scores are in `scores.txt`.

One attempt per model, on one client's rules: it shows which models are usable, not a ranking. Nemotron Ultra, Kimi, MiniMax, GLM and Step were also tried and gave no answer within the 65 seconds allowed; no output was kept for them. `run.mjs` is the script that called the models.
