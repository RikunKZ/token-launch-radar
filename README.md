# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/RikunKZ/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/RikunKZ/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Launch Radar ranks every launch candidate in a sealed DefiLlama snapshot — protocols that record no token, minus the wrapped, staked, bridged and exchange records that are not launches waiting to happen — by an implied token value calibrated from the snapshot's own launched protocols: a per-category market-cap/TVL multiple (median, shrunk toward the global median by sample size) adjusted for seven-day TVL growth, track record and chain breadth. All 204 candidates carry a concrete farm plan with costs and timelines, and the dashboard is sortable and filterable with a per-protocol detail view that shows the model's arithmetic for every number.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <directory holding snapshot.json>
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=s3ydy8s3&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
