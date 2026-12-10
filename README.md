# On Comms

> **Every token has a match. On Comms calls it.**

Pick a Solana token and a moment, and get a 45-second clip: football-style commentary over the chart, where every line is a real onchain event you can click.

Built for the Long Tail hackathon (CoinGecko API × Superteam), Analytics, Data & Media track. The full design is in [BUILD_PLAN.md](BUILD_PLAN.md).

## Status

Live at https://oncomms-web-production.up.railway.app

What works today:

- **Call the match.** Paste a token mint or pool address, pick a window, and get a clip in about a minute.
- **Fetch.** Pool info, trades and OHLCV from the CoinGecko onchain API, saved as a **trade record**.
- **Event detector.** A pure function from a trade record to an ordered list of match events, each with its numbers and transaction signatures.
- **Script.** Commentary where every number is checked against its event; a line that fails is rewritten or dropped.
- **Voice and clip.** The lines are voiced and timed to the chart. The clip plays on its page, with each line linked to its transaction.
- **Video.** Each clip is rendered to MP4 in 9:16 and 16:9.
- **Hashes.** SHA-256 of the canonical trade record and of the event list.

Not built yet: the onchain match report and the `verify` command.

## Run it

```
npm install
cp .env.example .env        # add your keys
npm run build
npm start                   # http://localhost:3000
npm test
```

To render MP4 files as well, run `npm run setup:video` once before `npm start`. It downloads a headless browser and bundles the clip composition. Rendering needs Linux, macOS or Windows x64; the `Dockerfile` does all of this in one build.

Each step also runs by itself:

```
npm run record -- --pool <pool address> --minutes 30 --name my-window
npm run detect -- records/my-window.json
npm run hash -- records/my-window.json
npm run script -- events/my-window.events.json
npm run voice -- scripts/my-window.script.json
npm run clip -- my-window
```

Without a key, `record` falls back to public access: the latest 300 trades only, and no liquidity events.

`npm test` re-runs detection on every file in `records/` and checks the result is byte-identical to the stored list in `events/`.

## How CoinGecko API is used

| Endpoint | Used for |
|---|---|
| `/onchain/networks/solana/tokens/{mint}/pools` | Resolve a token to its most liquid pool |
| `/onchain/networks/solana/pools/{pool}` | Pool name, DEX, tokens, creation time |
| `/onchain/networks/solana/pools/{pool}/trades/range` | Every trade in the window, with sender and signature |
| `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` | Candles for the chart |
| `/onchain/networks/solana/trending_pools` | Suggested pools on the home page |
| `/onchain/networks/solana/pools/{pool}/liquidity_events` | Liquidity added and removed (PumpSwap and Meteora DAMM v2) |

Data by CoinGecko API.

## How Solana is used

Every event carries the Solana transaction signatures it was derived from. The onchain match report and the `verify` script are Stage 4.
