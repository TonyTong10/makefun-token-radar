# makefun-token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/TonyTong10/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/TonyTong10/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar: it ranks 183 pre-token DeFi protocols by an implied launch value
derived from the sealed DefiLlama snapshot's own figures. Each protocol is priced at
its category's peer multiple — the median market-cap-to-TVL ratio of traded protocols
in the same category, winsorised and shrunk toward the global median — adjusted for
7-day TVL growth, time running without a token, and chain breadth. Every row carries
a concrete farm plan with costs and times. The dashboard is a static page with
filters, sorting, a per-protocol detail view, a live section showing the traded peers
at the market's own values, and a model sandbox that reprices the board live.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
