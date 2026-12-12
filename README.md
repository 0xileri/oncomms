# On Comms

> **Every token has a match. On Comms calls it.**

Paste a Solana token and get a voiced clip of its last minutes of trading, under a minute long: football-style commentary over the chart, where every line is a real onchain event you can check.

Built for the Long Tail hackathon (CoinGecko API × Superteam), Analytics, Data & Media track. It is a new project, built during the hackathon: the first commit is from 10 Dec 2026. The full design is in [BUILD_PLAN.md](BUILD_PLAN.md).

- **Live:** https://oncomms.up.railway.app
- **Proof for every claim:** [JUDGES.md](JUDGES.md)
- **Demo video (2:53):** https://youtu.be/3sPaYik1epg

## Screenshots

| Call the match | A clip, line by line, with its match report | On a phone |
|---|---|---|
| ![Home page: the replay monitor, the Call the match form and trending pools](docs/home.png) | ![Clip page: the player, the commentary lines with their transaction links, and the data source](docs/clip.png) | ![The clip page on a phone](docs/clip-phone.png) |

## Status

What works today:

- **Call the match.** Paste a token mint or pool address, pick the last 5, 15, 30 or 60 minutes, and get a clip. The clips made so far were playable after 10 to 45 seconds of work; clips are made one at a time, so it takes longer when others are ahead.
- **Fetch.** Pool info, trades and OHLCV from the CoinGecko onchain API, saved as a **trade record**.
- **Event detector.** A pure function from a trade record to an ordered list of match events, each with its numbers and transaction signatures.
- **Script.** Commentary where every number is checked against its event; a line that fails is rewritten by the model, then replaced by a plain sentence built by code from the event's facts, and dropped only if that fails too.
- **Voice and clip.** The lines are voiced and timed to the chart. The clip plays on its page, with each line about a trade or a liquidity move linked to its transactions.
- **Video.** Each clip is rendered to MP4 in 9:16 and 16:9.
- **Crowd.** A stadium crowd under the voice that follows the trading: louder when buyers are on top, a roar on the biggest buy, a groan on the biggest sell or a liquidity removal.
- **Match report.** SHA-256 of the canonical trade record, of the event list and (for new clips) of the captions, written to Solana mainnet in a memo transaction.
- **Liquidity from Solana.** Adds, removals and LP burns read from the pool's LP token transactions, for pools the CoinGecko endpoint does not cover. No LP burn has been recorded yet, so that path is covered by tests only.
- **Share.** A post on X filled in with the token, the biggest line and the link; the link has a preview card with an image.
- **Sign this clip.** The browser that made a clip can sign a second memo with a Solana wallet; the page then shows which wallet called it. Two clips on the live site have been signed this way on mainnet, and `verify` passes their author check. See [JUDGES.md, section 11](JUDGES.md#11-signing-a-clip).

Every claim has a command and an expected result in [JUDGES.md](JUDGES.md). It also lists the known limits, and what has and has not been tested.

## See the samples with no keys

Needs Node 20.9 or later; Node 24 is what the Docker image and CI use.

```
git clone https://github.com/0xileri/oncomms && cd oncomms
npm install
npm run demo                # rebuilds the three samples, checks them, starts the site
```

`npm run demo` rebuilds each sample from the files in the repo, requires the result to equal what ships byte for byte, then starts the site on http://localhost:3000 and prints the three clip links. No `.env` is needed.

```
npm test                    # no keys, no network
npm run verify -- collapse-cat   # checks a sample against Solana mainnet
```

## Make clips on your own machine

```
cp .env.example .env        # then fill in the keys below
npm run build
npm start                   # http://localhost:3000
```

Three keys are needed to make a new clip. The server answers a new-clip request with a plain sentence when one is missing.

| What | Variable | Notes |
|---|---|---|
| CoinGecko API | `COINGECKO_API_KEY` | A paid plan (`COINGECKO_PLAN=pro`) is needed for trades in a time range and for liquidity events. A Demo key (`COINGECKO_PLAN=demo`) gets a pool's last 300 trades only, and no liquidity events from the API. |
| Script model | `ANTHROPIC_API_KEY`, or `ONCOMMS_LLM_BASE_URL` with `ONCOMMS_LLM_API_KEY` | Called through the Anthropic SDK. |
| Speech | `ONCOMMS_TTS_API_KEY` | A key for the speech gateway named in `.env.example` (`ONCOMMS_TTS_BASE_URL`), with the model and voice the site uses. Another service works only if it answers `POST {base URL}/audio/speech` with raw PCM (`audio/pcm`). `ONCOMMS_TTS_FORMAT=pcm` adds `response_format: "pcm"` to the request for services that need to be asked; that has not been tested against one. |

Optional:

- **Match reports.** `npm run wallet -- --new` creates a wallet and adds it to `.env`. Without one, clips are made with no match report. `SOLANA_CLUSTER` is `devnet` unless set to `mainnet-beta`; on devnet, `npm run wallet -- --fund` asks the faucet for SOL. `npm run verify` holds a clip to the On Comms wallet on mainnet, so for a clip from your own copy pass `--wallet <your address> --cluster devnet`.
- **MP4 files.** Run `npm run setup:video` once before `npm start`. It downloads a headless browser and bundles the clip composition. Rendering needs Linux, macOS or Windows x64. Without it clips still play on their page, and the page says the video files are not available.
- **Docker.** The `Dockerfile` installs, runs the tests, sets up video and builds the site in one build. Its start script drops to the unprivileged `node` user when the host allows it and otherwise runs as root; which of the two happens on the live host has not been checked. `railway.json` holds the deploy settings.

Without a CoinGecko key the code falls back to the public GeckoTerminal API, for development only (`npm run dev`, or the command line): the latest 300 trades, no liquidity events from the API, and clips are credited "Data by GeckoTerminal API". A server started with `npm start` refuses to make clips without a CoinGecko key.

New clips from the form are limited per visitor and per day (`CLIPS_PER_VISITOR_PER_DAY`, default 3, and `CLIPS_PER_DAY`, default 40). Tries that fail and are given back are capped as well, at five times those figures. Clips are stored under `./data` unless `DATA_DIR` says otherwise.

## Commands

Each step runs by itself. `record` needs a paid CoinGecko key for `--from`/`--to` or for more than a pool's last 300 trades, `script` a model key, `voice` a speech key:

```
npm run record -- --pool <pool address> --minutes 30 --name my-window
npm run record -- --token <mint> --from 2026-12-09T17:00:00Z --to 2026-12-09T17:40:00Z --name my-window
npm run detect -- records/my-window.json
npm run hash -- records/my-window.json
npm run script -- records/my-window.json
npm run voice -- scripts/my-window.script.json
npm run clip -- my-window
```

Others:

```
npm run demo                                   # rebuild the samples with no keys, start the site and print their links
npm run verify -- <sample name or clip URL>    # check a clip against Solana
npm run liquidity -- --record records/<name>.json   # liquidity moves and LP burns from Solana RPC
npm run scan:liquidity -- --hours 6            # look for liquidity moves in new and trending pools
npm run timing                                 # how long recent clips took on the live site
npm run report -- my-window                    # write the match report of a clip built with the steps above, from your own wallet
npm test                                       # all tests
npm run typecheck
```

`npm test` re-runs detection on every file in `records/` and checks the result is byte-identical to the stored list in `events/`.

## How CoinGecko API is used

| Endpoint | Used for |
|---|---|
| `/onchain/networks/solana/tokens/{mint}/pools` | Resolve a token to its most liquid pool |
| `/onchain/networks/solana/pools/{pool}` | Pool name, DEX, tokens, creation time |
| `/onchain/networks/solana/pools/{pool}/trades/range` | Every trade in the window, and up to an hour before it as a baseline, up to the fetch limit; with sender and signature, anomalous trades included and flagged |
| `/onchain/networks/solana/pools/{pool}/trades` | A pool's last 300 trades, when the key is a Demo key |
| `/onchain/networks/solana/pools/{pool}/ohlcv/{timeframe}` | Candles for the chart |
| `/onchain/networks/solana/trending_pools` | Suggested pools on the home page |
| `/onchain/networks/solana/pools/{pool}/liquidity_events` | Liquidity added and removed (PumpSwap and Meteora DAMM v2) |
| `/onchain/networks/solana/new_pools` | Pools to look at in `npm run scan:liquidity` |

Every event in a clip, including new highs, new lows and comebacks, is worked out from the trades. The candles are only drawn.

If the window and its lead-in hold more trades than the fetch limit (about 6,000), the lead-in is cut first and then the window is shortened. Trades are never sampled, and the clip shows the window it really covers. The comeback sample has no lead-in for this reason.

Each clip page has a "Data by CoinGecko API" section that shows, from the clip's own trade record, how many trades were fetched, from which of these endpoints, and when. The credit is also on every frame of the video.

Data by CoinGecko API.

## How Solana is used

- **Lines link to their transactions.** Each event carries the Solana signatures it was derived from, and the clip page links them to Solscan. The crowd line (buyers against sellers) is a count across the whole window and has no single transaction.
- **Match report onchain.** The trade record and the event list are each hashed (SHA-256 of canonical JSON) and written to Solana in a memo transaction signed by the On Comms wallet, `E3PsBDn26EYavoxU72EdrF68tqM6kUsdrJ4cFmjzHmnZ`. New clips add a third hash, of the captions. The clip page links to the transaction. Reports are on mainnet. If a report cannot be written at once, the clip is still made and the report is tried again a few times.
- **`npm run verify`** checks a clip on your machine:

```
npm run verify -- collapse-cat
npm run verify -- https://oncomms.up.railway.app/clip/<id>
```

It recomputes the record hash, re-derives the event list from the record and compares its hash, checks that every line is one of the selected events, and runs the number check on every caption against its event. It reads the memo back from Solana mainnet, compares the hashes, the pool and the window, and requires the signer to be the On Comms wallet, which is fixed in the code and not taken from the clip. Then it reads trades from Solana mainnet RPC: every trade the commentary links to, and a random sample across the record. For each trade it checks that the transaction succeeded, has the recorded block time, includes the pool, was signed by the recorded wallet, and moved the recorded amount of the token out of the pool (a buy) or into it (a sell). The clip's window, chart bars and pool details are rebuilt from the record and have to match.

It does not prove that no trade is missing from the record, or the USD values: those come from CoinGecko. The voice track and the chart picture are not covered by any hash. For the samples and for clips made before captions were hashed, the captions are checked against the record but are not in the onchain report; the command says so.

- **Liquidity moves and LP burns from RPC.** The pool account is read to find its LP token and vaults, then each LP token transaction in the window is classified: LP minted and both vaults up is an add, LP burned and both vaults down is a removal, LP burned with the vaults untouched is a burn. `verify` reads again every liquidity transaction the commentary speaks about, and up to 5 others that were read from Solana (`--trades all` for every one). It checks the kind and the time, and the token amount for events read from Solana. Pools with no LP token are reported as not covered.
- **Sign this clip.** The browser that made a clip can have a wallet sign a memo with the clip's hashes. The site reads the transaction back from Solana and checks the hashes, the pool and that the memo names the paying wallet as its signer before showing "Called by". Run with real wallets on two live clips (JUDGES.md, section 11).
