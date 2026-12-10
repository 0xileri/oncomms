# On Comms — Build Plan

> **Every token has a match. On Comms calls it.**
> Pick a Solana token and a moment, and get a 45-second clip: football-style commentary over the chart, where every line is a real onchain event you can click.

- **Hackathon:** Long Tail — CoinGecko API × Superteam (Solana)
- **Track:** Analytics, Data & Media
- **Stack:** Next.js, Postgres, Remotion (video render), a language model for the script, a speech API for the voice, Solana RPC and a memo transaction for the match report

## Who it is for

**People who post about Solana tokens every day:** KOLs, community managers and traders who write recaps. Today a recap is a chart screenshot and a paragraph that nobody can check. On Comms gives them a clip people will watch to the end, and that anyone can verify line by line.

The insight is in what the commentary picks out: one wallet making most of the trades, thousands of buyers and a handful of sellers, liquidity leaving seconds before the low. Those are the things a chart alone does not show.

---

## 1. What you experience in 60 seconds

1. Open the link. A finished clip is already playing with captions, and one click turns the sound on (browsers block sound before a click). No wallet or signup.
2. Click any caption. It opens the transaction on Solscan that the line was written from.
3. Pick a token and a window (or one of the suggested ones) and press **Call the match**. The web preview plays as soon as the audio is ready, and the MP4 follows.
4. Press **Match report**. It shows the clip's trade record, its event list, their hashes, and the Solana transaction that recorded them.
5. **Download** the MP4 (9:16 or 16:9), or **Share** a link to the clip page with the post text filled in.

## 2. Core design

The commentary has to be **true** and **worth posting**. Three parts:

### 2a. Event detection

One pass over a pool's trades and liquidity for the chosen window produces an ordered **event list**. Each event has a type, a timestamp, the numbers, and the transaction signature(s) behind it.

| Event | Source | Football meaning |
|---|---|---|
| First trade in the window (or pool creation, when in range) | CoinGecko pool info + pool trades | Kick-off |
| Big buy / big sell (> p99 of that pool's trade sizes) | CoinGecko pool trades | Shot, goal |
| New high / new low in the window | CoinGecko OHLCV | Goal / conceded |
| Buy run or sell run, pressure flips | CoinGecko pool trades | Spell of possession, counter-attack |
| One wallet doing most of the trades | CoinGecko pool trades, grouped by sender | "Playing one-twos with itself" |
| Buyers vs sellers count | CoinGecko pool trades, unique senders | Crowd, turnstiles, exits |
| Liquidity added / removed | CoinGecko `liquidity_events` for PumpSwap and Meteora DAMM v2 pools (events from May 2026); Solana RPC for other DEXs and earlier dates | Pitch extended / pitch pulled |
| LP tokens burned | Solana RPC | "They've taken the pitch with them" |
| Recovery from the window low | CoinGecko OHLCV | Equaliser |
| No trades for a while | CoinGecko pool trades | "Nothing happening in midfield" |

- **Every kind of match.** Pumps, whale buys and comebacks, as well as collapses.
- **One pool per clip.** A token is resolved to its most liquid pool, and the pool address is shown on the clip page.
- **Buys and sells are always from the picked token's side**, whichever way round the pool lists its two tokens.
- **Flagged trades are kept.** Trades CoinGecko marks as anomalous are fetched and carried as a flag on the event, because wash trading is often the story.
- **"Big" has a fixed baseline.** The p99 is measured over the stored trade record, which includes a lead-in period before the window. If the record has fewer than 200 trades, the largest trades are used instead of a percentile.
- **Ranking.** A 45-second clip holds 6–7 lines. Events are scored and the top ones kept, in time order, always including the single biggest moment.
- **Honest scope.** A window can be any period the CoinGecko trade history covers for that pool. If it holds more trades than the fetch limit, the window is shortened, never sampled, so every count in the clip is a full count. The picker only offers what can be fetched. Each liquidity event is labelled with where it came from.
- **Times are UTC** and shown as UTC on the clip.
- **Deterministic.** The same trade record always gives the same event list.

### 2b. The script

- The model receives **only the event list** and a style guide. It returns one line per event, tagged with the event it came from, with every number written in digits.
- **Number check.**
  - An exact number or time in a line must equal a value in that line's event.
  - A rounded number is allowed only with a marker word ("nearly", "almost", "over", "about"), must be within 5% of the event's value, and must round in the direction the word says.
  - A line that fails is regenerated, then dropped. No line without a source event reaches the voice.
- **Actions only.** A line may say what happened onchain. It may not say who a wallet belongs to or what anyone intended, so no "the developer", "scam" or "insider". A word check rejects such lines.
- **Spoken numbers are produced by code, not by the model.** The checked digits are converted to words for the voice ("seventeen twenty-eight on the clock"), and the caption keeps the digits.
- **Original voice.** A house style: short lines, one build-up line before the biggest moment, one shouted line at it, a dry "full time" close. It does not imitate any real commentator.

### 2c. The clip

- **Voice:** the script is voiced as one continuous take, so the build-up carries into the shout. The start and end time of each line are taken from that take.
- **Crowd bed:** a crowd sound we generate ourselves. Its level follows buy pressure, with a roar on the biggest buy, a groan on the biggest sell or a liquidity pull, and silence in a quiet period.
- **Picture:** a candlestick chart that draws in sync with the audio, a marker for each event, the current line as a caption, a match clock, a score bar (buyers vs sellers), and CoinGecko attribution on every frame, following its attribution guide.
- **Timing:** each line's audio length sets how long its part of the chart stays on screen, so the shout lands on the candle it describes.

## 3. Architecture

```
Token + window ─► Fetch (CoinGecko REST: pool, trades, OHLCV, liquidity_events; Solana RPC: LP moves, burns)
               ─► Trade record (stored JSON) ─► Event detector ─► event list (JSON)
                        │                                              │
                        └────────── both hashed ──► Solana memo tx (match report)
                                                                       │
                                         ├─► Script model ─► number check ─► lines
                                         ├─► Speech API ─► one take + line timings
                                         └─► Remotion render ─► MP4 (9:16, 16:9) ─► clip page
Postgres: clips, trade records, event lists, lines, tx signatures, render status
```

- **The trade record is stored.** A clip is always rebuilt from the exact data it was made from, even if the upstream data is later revised.
- **Cached by (pool, window).** A clip that already exists is served instantly, and the sample clips keep working without any API call.
- **Keys stay on the server.**
- **No-key mode.** `npm run demo` rebuilds a sample clip end to end from a recorded trade record and its saved audio, with no API keys.

## 4. Solana integration

1. **Onchain data beyond the API.** Liquidity moves on DEXs the CoinGecko endpoint does not cover, and LP burns, are read from Solana RPC.
2. **Match report onchain.** The trade record and the event list are each hashed (SHA-256 of canonical JSON) and written to Solana mainnet in a memo transaction signed by the On Comms wallet.
3. **Sign your clip.** The person who made a clip can connect a wallet and sign a second memo carrying the same hashes. The clip page then shows "called by" with their wallet, so a posted clip is tied to its author onchain. This step is optional and nothing is needed to watch or make a clip.
4. **Every line links to its transaction(s)** on Solscan.
5. **`verify` script** takes a clip, checks the stored trade record against the hash onchain, re-derives the event list from it, and re-fetches a sample of the trades from RPC. For each it checks that the transaction succeeded, touches the pool, has the recorded block time, and moved the picked token in the recorded direction and amount for the sender.

## 5. Proof — `JUDGES.md`

| Claim | Command | Expected result |
|---|---|---|
| It runs without keys | `npm run demo` | A sample clip is rebuilt from recorded data and plays locally |
| Every line comes from a real event | `npm run verify -- --clip <id>` | Every line maps to an event; sampled signatures found onchain; direction, token amount and block time match |
| No line names a person or a motive | `npm test -- claims` | No sample line contains an identity or intent claim |
| No number is invented | `npm test -- numbers` | Every number in every line of the sample clips passes the number check |
| Detection is deterministic | `npm test` | Same trade record gives a byte-identical event list and hash |
| The hashes are onchain | Solscan link per clip | Memo equals the hashes printed by `npm run hash -- --clip <id>` |
| A clip can be signed by its author | Solscan link on a signed sample clip | Second memo carries the same hashes, signed by the wallet shown as "called by" |
| Liquidity pull is timed to the second | Sample clip + liquidity-event tx link | Event timestamp = block time of the removal |
| Time to make a clip | `npm run timing -- --runs 5` | Median and worst time from request to preview and to MP4, as measured |

Plus timed live runs: a screen recording of a fresh token going from pick to finished clip, with a clock in view.

## 6. Build stages

| Stage | Work | Done when |
|---|---|---|
| **1. Events** | Fetch, stored trade record and event detector on three recorded windows: a collapse, a pump, a comeback | Three event lists that read like a match |
| **2. Voice** | Script prompt, number check, spoken-number converter, speech, crowd bed | Three audio clips worth posting |
| **3. Clip** | Chart and captions synced to audio, MP4 render, clip page with clickable lines | A finished MP4 from a picked token, end to end |
| **4. Proof** | Match report memo tx, wallet signing of clips, `verify` / `hash` / `timing` / `demo` scripts, `JUDGES.md`, deploy | Every proof row passes on the deployed URL |
| **5. Submission** | Timed live runs; README with setup, `.env.example`, "How CoinGecko API is used", "How Solana is used" and screenshots; demo video of at most 3 minutes | Submitted |
