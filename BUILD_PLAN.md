# On Comms — Build Plan

> **Every token has a match. On Comms calls it.**
> Pick a Solana token and a moment, and get a clip of about 45 seconds: football-style commentary over the chart, where every line is a real onchain event you can click.

- **Hackathon:** Long Tail — CoinGecko API × Superteam (Solana)
- **Track:** Analytics, Data & Media
- **Stack:** Next.js, Remotion (video render), a language model for the script, a speech API for the voice, Solana RPC and a memo transaction for the match report
- **Live:** https://oncomms.up.railway.app · proof for every claim in [JUDGES.md](JUDGES.md)

## Who it is for

**People who post about Solana tokens every day:** KOLs, community managers and traders who write recaps. Today a recap is a chart screenshot and a paragraph that nobody can check. On Comms gives them a clip people will watch to the end, and that anyone can verify line by line.

The insight is in what the commentary picks out: one wallet making most of the trades, thousands of buyers and a handful of sellers, liquidity leaving seconds before the low. Those are the things a chart alone does not show.

---

## 1. What you experience in 60 seconds

1. Open the link. A finished clip is already playing with captions, and one click turns the sound on (browsers block sound before a click). No wallet or signup.
2. Click any caption. It opens the transaction on Solscan that the line was written from.
3. Pick a token and a window (or one of the suggested ones) and press **Call the match**. The web preview plays as soon as the audio is ready, and the MP4 follows.
4. Read the **Match report** on the clip page. It shows the hash of the clip's trade record, the hash of its event list, the Solana transaction that recorded them, and the command that checks all of it.
5. **Download** the MP4 (9:16 or 16:9), or share the link to the clip page.

## 2. Core design

The commentary has to be **true** and **worth posting**. Three parts:

### 2a. Event detection

One pass over a pool's trades and liquidity for the chosen window produces an ordered **event list**. Each event has a type, a timestamp, the numbers, and the transaction signature(s) behind it.

| Event | Source | Football meaning |
|---|---|---|
| First trade in the window (or pool creation, when in range) | CoinGecko pool info + pool trades | Kick-off |
| Big buy / big sell (above both the p99 and 5× the median of that pool's trade sizes) | CoinGecko pool trades | Shot, goal |
| New high / new low in the window | CoinGecko OHLCV | Goal / conceded |
| Buy run or sell run, pressure flips | CoinGecko pool trades | Spell of possession, counter-attack |
| One wallet doing most of the trades | CoinGecko pool trades, grouped by sender | "Playing one-twos with itself" |
| Buyers vs sellers count | CoinGecko pool trades, unique senders | Crowd, turnstiles, exits |
| Liquidity added / removed | CoinGecko `liquidity_events` for PumpSwap and Meteora DAMM v2 pools (events from May 2026) | Pitch extended / pitch pulled |
| Recovery from the window low | CoinGecko OHLCV | Equaliser |
| No trades for a while | CoinGecko pool trades | "Nothing happening in midfield" |

- **Every kind of match.** Pumps, whale buys and comebacks, as well as collapses.
- **One pool per clip.** A token is resolved to its most liquid pool, and the pool address is shown on the clip page.
- **Buys and sells are always from the picked token's side**, whichever way round the pool lists its two tokens.
- **Round trips are not big trades.** A transaction that both buys and sells in the pool is left out of the big-trade events.
- **Flagged trades are kept.** Trades CoinGecko marks as anomalous are fetched and carried as a flag on the event, because wash trading is often the story.
- **"Big" has a fixed baseline.** The threshold is measured over the stored trade record, which includes a lead-in period before the window. If the record has fewer than 200 trades, the largest trades are used instead of a percentile.
- **Ranking.** A clip holds up to 7 lines. Events are scored and the top ones kept, in time order, always including the single biggest moment.
- **Honest scope.** A window can be any period the CoinGecko trade history covers for that pool. If it holds more trades than the fetch limit (about 6,000), the window is shortened, never sampled, so every count in the clip is a full count, and the clip shows the window it really covers.
- **Times are UTC** and shown as UTC on the clip.
- **Deterministic.** The same trade record always gives the same event list.

### 2b. The script

- The model receives **only the event list** and a style guide. It returns one line per event, tagged with the event it came from, with every number written in digits.
- **Number check.**
  - An exact number or time in a line must equal a value in that line's event.
  - A rounded number is allowed only with a marker word ("nearly", "almost", "over", "about"), must be within 5% of the event's value, and must round in the direction the word says.
  - A line about an event that has numbers must state at least one of them, so no line is only atmosphere.
  - A line that fails is regenerated, then dropped. No line without a source event reaches the voice.
  - Known limit: the check confirms a number belongs to the event, not that it is attached to the right noun.
- **Actions only.** A line may say what happened onchain. It may not say who a wallet belongs to or what anyone intended, so no "the developer", "scam" or "insider". A word check rejects such lines.
- **Spoken numbers are produced by code, not by the model.** The checked digits are converted to words for the voice ("seventeen twenty-eight on the clock"), and the caption keeps the digits.
- **House style.** Short lines, tension building into the biggest moment, one shouted line at it, a dry "full time" close. The script never names or imitates a real commentator, club or player.

### 2c. The clip

- **Voice:** every line is voiced in the same commentator voice, a football-commentary voice from the speech provider's public library. Each line is brought to the same loudness, and its start and end times set the clip's timing.
- **Picture:** a candlestick chart that draws in sync with the audio, a marker for each event, the current line as a caption, a match clock, a score bar (buyers vs sellers), and "Data by CoinGecko API" on every frame.
- **Timing:** each line's audio length sets how long its part of the chart stays on screen, so the shout lands on the candle it describes.

## 3. Architecture

```
Token + window ─► Fetch (CoinGecko REST: pool, trades, OHLCV, liquidity_events)
               ─► Trade record (stored JSON) ─► Event detector ─► event list (JSON)
                        │                                              │
                        └────────── both hashed ──► Solana memo tx (match report)
                                                                       │
                                         ├─► Script model ─► number check ─► lines
                                         ├─► Speech API ─► one voice, line timings
                                         └─► Remotion render ─► MP4 (9:16, 16:9) ─► clip page
Stored per clip: trade record, event list, script, audio, clip data, MP4s, status
```

- **The trade record is stored.** A clip is always rebuilt and checked from the exact data it was made from, even if the upstream data is later revised.
- **The clip plays before the video is rendered.** The web player shows it as soon as the audio is ready; the MP4s follow.
- **Keys stay on the server.** New clips are limited per visitor and per day.
- **Sample clips need no keys.** Three recorded windows ship with the repo, with their trade records, event lists, scripts and audio.

## 4. Solana integration

1. **Every line links to its transaction(s)** on Solscan.
2. **Match report onchain.** The trade record and the event list are each hashed (SHA-256 of canonical JSON) and written to Solana in a memo transaction signed by the On Comms wallet. The memo also carries the pool address and the window. Reports are on devnet today; mainnet is a configuration change.
3. **`verify` script** takes a sample or the URL of any clip on the site. It recomputes the record hash, re-derives the event list from the record, reads the memo back from Solana and compares both hashes and the signer, then fetches a sample of the trades from Solana mainnet RPC. For each trade it checks that the transaction succeeded, has the recorded block time, includes the pool, was signed by the recorded wallet, and moved the recorded amount of the token out of the pool (a buy) or into it (a sell). The pool's balance is checked, not the sender's, because a sender can pass the tokens on within the same transaction, as an arbitrage does.

Designed, not built:

- **Sign your clip.** The person who made a clip signs a second memo with their own wallet, and the clip page shows "called by".
- **Onchain data beyond the API.** Liquidity moves on DEXs the CoinGecko endpoint does not cover, and LP burns, read from Solana RPC.

## 5. Proof — `JUDGES.md`

| Claim | Command | Expected result |
|---|---|---|
| Every line comes from real trades | `npm run verify -- collapse-cat` | Hashes match, every line maps to an event, sampled trades match Solana mainnet; ends `VERIFIED` |
| Any clip on the site can be checked | `npm run verify -- <clip page URL>` | The same checks, on data fetched from the site |
| The hashes are onchain | `npm run hash -- records/collapse-cat.json` + Solscan link | The memo carries the two printed hashes |
| Detection is deterministic | `npm test -- detect` | Same trade record gives a byte-identical event list |
| No number is invented | `npm test -- numbers` | Every published sample line passes the number check |
| No line names a person or a motive | `npm test -- claims` | Identity, intent and advice wording is rejected; no sample line has any |

Measured on the live site: a clip was playable 25 seconds after the request, and both MP4s were ready 119 seconds after that (one run, 519 trades).

## 6. Build stages

| Stage | Work | Status |
|---|---|---|
| **1. Events** | Fetch, stored trade record and event detector on three recorded windows: a collapse, a pump, a comeback | Done |
| **2. Voice** | Script prompt, number check, spoken-number converter, speech in one voice | Done |
| **3. Clip** | Chart and captions synced to audio, MP4 render, clip page with clickable lines, "Call the match" | Done |
| **4. Proof** | Match report memo tx, `verify` and `hash` scripts, `JUDGES.md`, deploy | Done on devnet |
| **5. Submission** | README with setup, `.env.example`, "How CoinGecko API is used", "How Solana is used" and screenshots; demo video of at most 3 minutes | In progress |
