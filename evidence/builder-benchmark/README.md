# Builder benchmark (19 and 20 December)

Each model was given the same rules (`products/larkspur-pantry-2756c564/mold-1.0.0.json`, from run 01a28e70) and asked once to write `decide()`. The result was scored with the examiner's 20 checks from that run (`checks-1.0.0.json` in the same folder). The code each model wrote is here as `bench-<model>.mjs`, and the scores are in `scores.txt`.

`node evidence/builder-benchmark/run.mjs` computes the scores again from that code, without calling a model. With a provider and a model name it asks the model; a third argument sets the time limit in seconds.

One attempt per model, on one client's rules: it shows which models are usable, not a ranking. Nemotron Ultra, Kimi, MiniMax, GLM and Step were also tried and gave no answer within the 65 seconds allowed; no output was kept for them.
