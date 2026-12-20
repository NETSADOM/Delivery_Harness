# Replay of recorded Larkspur tickets (20 December, 00:17 to 00:27 UTC)

The 40 complaint tickets (LK-1 to LK-40) recorded in run 01a29022 were sent again to a freshly built app, with free NVIDIA models and a local stand-in for the client's services. The result per ticket is in `replay-larkspur.csv`: 40 tickets, 40 finished, 192 s. They arrived almost together, so the seconds include waiting in line.

The two fresh builds from the same rules, before and after complete checks were kept from an answer cut off at the length limit:

- before: `BUILD 357s code+agent 5/7 failing R8,R9 {"builder":"poolside/laguna-xs-2.1","examiner":"nvidia/nemotron-3.5-super-vl-120b-a12b"}`
- after: `BUILD 159s code+agent 18/22 failing R4,R8 {"builder":"poolside/laguna-xs-2.1","examiner":"nvidia/nemotron-3.5-super-vl-120b-a12b"}`

Limits: the fixes were written after seeing these same tickets, so this is a regression check, not proof on unseen work. The right answers were judged by us from the rules, not by Sim Hours. The replay script is not in this repository, because it holds the client's recorded messages.
