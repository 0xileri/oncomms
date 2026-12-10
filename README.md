# On Comms

> **Every token has a match. On Comms calls it.**

Pick a Solana token and a moment, and get a 45-second clip: football-style commentary over the chart, where every line is a real onchain event you can click.

Built for the Long Tail hackathon (CoinGecko API × Superteam), Analytics, Data & Media track. The full design is in [BUILD_PLAN.md](BUILD_PLAN.md).

## Status

Stage 1 of 5 (events) is in progress. What works today:

- **Fetch.** Pool info, trades and OHLCV from the CoinGecko onchain API, saved as a **trade record**.
- **Event detector.** A pure function from a trade record to an ordered list of match events, each with its numbers and transaction signatures.
- **Hashes.** SHA-256 of the canonical trade record and of the event list.

Not built yet: the script, the voice, the video, the onchain match report, the web app.

## Run it

```
npm install
cp .env.example .env        # add your CoinGecko API key
npm run record -- --pool <pool address> --minutes 30 --name my-window
npm run detect -- records/my-window.json
npm run hash -- records/my-window.json
npm test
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
| `/onchain/networks/solana/pools/{pool}/liquidity_events` | Liquidity added and removed (PumpSwap and Meteora DAMM v2) |

Data by CoinGecko API.

## How Solana is used

Every event carries the Solana transaction signatures it was derived from. The onchain match report and the `verify` script are Stage 4.
