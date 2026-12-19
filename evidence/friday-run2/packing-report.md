# The packing report that was reported but not filed

Run 01a28e70, request `packing-report-w11`, 2026-12-19. These are the trace events of that delivery, shortened.

| Time (UTC) | Event | What it says |
|---|---|---|
| 13:20:50 | deliver.start | `schedule.packing_report`, week 2026-W10 |
| 13:20:54 | app.decision | "file the weekly packing report with the kitchen via kitchen_file_p…" |
| 13:20:58 | app.guard_dropped | `kitchen_file_packing_report`: "action not in the decision" |
| 13:20:59 | deliver.done | status `handled`, "R8: filed the 2026-W10 packing report with the kitchen" |

The last line is false: the call had been dropped one second earlier. The fix is in `src/gen/app.mjs` (`jobTools`, `jobCalls`): a scheduled job makes its call or fails and is retried. It is tested in `tests/gen.test.mjs`.
