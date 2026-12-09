# token-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/khoa-data/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/khoa-data/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for [make.fun's token-radar-01 bounty](https://make.fun/bounty/token-radar-01). It reads DefiLlama's sealed protocol snapshot, finds the protocols that record no token (and are not wrapped, staked, bridged or exchange products of one that trades), and ranks them by the value their launch would imply, each with a costed farm plan. A static, offline dashboard shows the board, a detail view per protocol and filters.

## The value model (`peer-multiple-2`, in `lib/model.ts`)

```
implied value = TVL × peer_multiple(category) × momentum(7d) × time_without_token(age) × reach(chains)
```

- **Peer multiple**: the log-median market cap / TVL of protocols in the same category whose token trades, shrunk toward the market-wide median (k = 4) and bounded 0.03 to 1.0. It comes from the snapshot itself; no protocol name is hardcoded.
- **Momentum**: 1 + 0.6 × ln(1 + 7d TVL change), the change clamped to −50 %…+100 %.
- **Time without a token**: 0.75 for fresh listings, 1.2 from 6 to 18 months, fading to 0.6 past three years.
- **Reach**: +4 % per extra chain, up to 6.
- **Per $1k held**: 8 % of the value as a community drop, shared pro rata to TVL.
- A backtest on the 128 protocols whose token trades shows the model's median actual/model ratio near 1.

Protocols whose token (or parent protocol's token) already trades are kept on a separate tab.

## Run it

```sh
node main.ts --input input/snapshot.json --output out   # Node 22.18+, no dependencies
# open out/dashboard/index.html in a browser
```

In the grader the program reads `/input/snapshot.json` and writes `/output`. `tools/build.sh` rebuilds and retakes the three screenshots (needs Playwright and Chrome); `node tools/check-gate.mjs out` re-checks the gate's rules.

Implied values are this radar's own estimate, not a forecast and not financial advice. A protocol on the board records no token on DefiLlama; that is not proof it has none.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
