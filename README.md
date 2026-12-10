# On Comms

> **Every token has a match. On Comms calls it.**

Pick a Solana token and a moment, and get a 45-second clip: football-style commentary over the chart, where every line is a real onchain event you can click.

Built for the Long Tail hackathon (CoinGecko API × Superteam), Analytics, Data & Media track. The full design is in [BUILD_PLAN.md](BUILD_PLAN.md).

## Screenshots

| Call the match | A clip, line by line, with its match report |
|---|---|
| ![Home page with the Call the match form, trending pools and the latest clip](docs/home.png) | ![Clip page with the player, clickable commentary lines, MP4 downloads and the match report](docs/clip.png) |

## Status

Live at https://oncomms.up.railway.app

What works today:

- **Call the match.** Paste a token mint or pool address, pick a window, and get a clip in about a minute.
- **Fetch.** Pool info, trades and OHLCV from the CoinGecko onchain API, saved as a **trade record**.
- **Event detector.** A pure function from a trade record to an ordered list of match events, each with its numbers and transaction signatures.
- **Script.** Commentary where every number is checked against its event; a line that fails is rewritten or dropped.
- **Voice and clip.** The lines are voiced and timed to the chart. The clip plays on its page, with each line linked to its transaction.
- **Video.** Each clip is rendered to MP4 in 9:16 and 16:9.
- **Crowd.** A stadium crowd under the voice that follows the trading: louder when buyers are on top, a roar on the biggest buy, a groan on the biggest sell or a liquidity removal.
- **Match report.** SHA-256 of the canonical trade record and of the event list, written to Solana mainnet in a memo transaction.
- **Sign this clip.** The person who made a clip can sign a second memo with their own wallet; the page then shows who called it.
- **Liquidity from Solana.** Adds, removals and LP burns read from the pool's LP token transactions, for pools the CoinGecko endpoint does not cover.
- **Share.** A post on X filled in with the token, the biggest line and the link; the link has its own preview.

Every claim has a command and an expected result in [JUDGES.md](JUDGES.md).

See the samples with no keys at all:

```
npm install
npm run demo                # rebuilds the three samples, checks them, opens the site
```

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
npm run script -- records/my-window.json
npm run voice -- scripts/my-window.script.json
npm run clip -- my-window
```

Other commands:

```
npm run demo                                   # rebuild the samples with no keys and open them
npm run verify -- <sample name or clip URL>    # check a clip against Solana
npm run liquidity -- --record records/<name>.json   # liquidity moves and LP burns from Solana RPC
npm run scan:liquidity -- --hours 6            # look for liquidity moves in new and trending pools
npm run timing                                 # how long recent clips took on the live site
```

Without a key, `record` falls back to public access: the latest 300 trades only, and no liquidity events from the API.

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

- **Every line links to its transaction.** Each event carries the Solana signatures it was derived from, and the clip page links them to Solscan.
- **Match report onchain.** The trade record and the event list are each hashed (SHA-256 of canonical JSON) and written to Solana in a memo transaction signed by the On Comms wallet. The clip page links to it. Reports are on mainnet.
- **`npm run verify`** checks a clip without trusting the site:

```
npm run verify -- collapse-cat
npm run verify -- https://oncomms.up.railway.app/clip/<id>
```

It recomputes the record hash, re-derives the event list from the record and compares its hash, reads the memo back from Solana and compares both hashes and the signer, then fetches a sample of the trades from Solana mainnet RPC. For each trade it checks that the transaction succeeded, has the recorded block time, includes the pool, was signed by the recorded wallet, and moved the recorded amount of the token out of the pool (a buy) or into it (a sell).

- **Liquidity moves and LP burns from RPC.** The pool account is read to find its LP token and vaults, then each LP token transaction in the window is classified: LP minted and both vaults up is an add, LP burned and both vaults down is a removal, LP burned with the vaults untouched is a burn. `verify` reads those transactions again. Pools with no LP token are reported as not covered.
- **Sign this clip.** The author's wallet signs a memo with the clip's hashes. The site reads the transaction back from Solana and checks the hashes, the pool and the signer before showing "called by".

To write match reports from your own copy: `npm run wallet -- --new`, fund the printed address, then `npm run report -- <sample name>`.
