---
"@cloudhal/core-ts": patch
---

The snapshot squash no longer stops at sessions that may not fold (#973). When a run's first sessions were all named by an approval or a release, every later run tried the same ones again, and nothing behind them was ever folded. This could happen on the Free plan's budget, which has room for about nine sessions a run. A run now goes on after the sessions it has tried. If `history.squash` is changed while a run is at work, the snapshots it had left are judged later under the new setting, instead of being passed over.
