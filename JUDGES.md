# On Comms: check every claim yourself

Live site: https://oncomms.up.railway.app

Each claim below has a command you can run and the result to expect. Sections 1 to 6 and 8 to 11 run from a fresh clone with no API keys. Sections 1 and 9 read Solana mainnet through the public RPC; the rest need no network. Only making a new clip on your own machine needs keys.

```
git clone https://github.com/0xileri/oncomms && cd oncomms
npm install
```

Node 24 is what the Docker image and the CI job use, and what these commands were run on.

What was run for this document, and what has not been tested, is listed at the end.

## 1. Every line comes from real trades

```
npm run verify -- collapse-cat
```

Expected: 21 lines starting `PASS`, one `NOTE`, and at the end

```
VERIFIED: the hashes, the captions and the match report agree, and 12 of 5,997 trade transactions were checked on Solana mainnet.
1 note(s) above say what this run could not cover.
Not checked: that no trade is missing from the record, and USD values. Those come from CoinGecko.
```

What it checks. The clip and its trade record are read from this repo (or fetched from the site, for a clip URL); everything else is worked out on your machine or read from Solana:

1. The SHA-256 of the trade record equals the hash in the clip.
2. Event detection, re-run on that record, gives an event list with the hash in the clip.
3. The clip names the pool, token and exchange of the record, and its window and chart bars, rebuilt from the record, come out the same.
4. Each of the 7 commentary lines is one of the events the detector selected, used once, with that event's type, time and transactions, in the order the events happened.
5. Every caption passes the number check (section 4) against the facts of its own event, re-derived from the record.
6. The match report is on Solana mainnet, its memo carries the two hashes, the pool and the window, and it was signed by the On Comms wallet `E3PsBDn26EYavoxU72EdrF68tqM6kUsdrJ4cFmjzHmnZ`. The wallet and the cluster are constants in the code (`src/core/report.ts`), not values taken from the clip, so a clip that names another wallet or cluster fails.
7. When the report was written, from its block time, and how long after the window closed. A report dated before the end of its window fails.
8. Trades, read from Solana mainnet RPC: every trade transaction the commentary links to (7 here), and 5 more drawn at random, one from each fifth of the record in time order. For each: the transaction succeeded, has the recorded block time, includes the pool, was signed by the recorded wallet, and moved the recorded amount of the token out of the pool (a buy) or into it (a sell).

The `NOTE` reads `This clip predates caption hashing`. The three samples, and every clip made on the site before captions were hashed, have reports that carry the record hash and the event list hash only. Their captions are checked against the record on every run (step 5), but the onchain report cannot show whether the wording was changed after it was written. Clips made from now on carry a third hash, of the captions, in the clip and in the memo; `verify` recomputes it, and a new clip or report without it fails.

A clip made by the current code, with the caption hash in its report (made on the live site on 2026-12-12):

```
npm run verify -- https://oncomms.up.railway.app/clip/mmxke68id446e
```

Expected: 26 lines starting `PASS`, no `NOTE`, among them

```
PASS  Event list re-derived from the record (detector version 2) matches the clip
PASS  Every caption passes the fact check against its event (version 2 rules)
PASS  Caption hash recomputed from the captions matches the clip
PASS  Match report carries the caption hash
PASS  Match report was written 2026-12-12 12:29:49 UTC, 93 seconds after the window closed
VERIFIED: the hashes, the captions and the match report agree, and 15 of 5,998 trade transactions were checked on Solana mainnet.
```

What `verify` does not prove, and says so on every run:

- That no trade is missing from the record, and the USD value of a trade. Both come from CoinGecko.
- Anything about the voice track or the chart picture. No hash covers them.
- Anything before the report's block time. The hashes show nothing was changed after it.

Options:

```
npm run verify -- pump-qepe                 # the other samples: pump-qepe, comeback-rumors
npm run verify -- collapse-cat --trades 20  # 20 random trades besides the commentary's own
npm run verify -- collapse-cat --trades all # every trade in the record (slow)
npm run verify -- collapse-cat --seed 7     # repeat an earlier run's random draw; each run prints its seed
npm run verify -- https://oncomms.up.railway.app/clip/<id>
```

If a line says a trade `could be read from Solana` and fails, the public RPC refused or dropped the request. That counts as a failure, because the trade was not checked. Run it again, or set `SOLANA_MAINNET_RPC_URL` to your own endpoint.

For a clip from your own copy of the site, signed by your own wallet: `--wallet <address> --cluster devnet`. The output then says the pass is against that wallet and not the On Comms one.

## 2. The hashes are onchain

```
npm run hash -- records/collapse-cat.json
```

Expected:

```
record  d15223be497d6ace7633b0e54b7ab84dbf398a8eb0c429312ea6f003fc8b7c93
events  c039e5af11e2f772695b6de1d7885cedfc2e47bdb290524d89243a88fda70bc6
```

Open the memo transaction and read the same two values in its memo:

| Clip | Window (UTC) | Match report |
|---|---|---|
| Collapse, CAT / SOL | 2026-12-09 23:25 to 23:55 | [2hNmdny1…](https://solscan.io/tx/2hNmdny1S81bFYSKd59kfukdyPE6uyxzBqxV4jzLr7VQrdzvDxhKrtdj443QcRNu3UfT318fcnxsWsRvZW2bBEH5) |
| Pump, QEPE / WBTC | 2026-12-10 00:15 to 00:45 | [4U3KXJ9L…](https://solscan.io/tx/4U3KXJ9LH5TdgPNVxT6kEKvtawPRFRKZpHGioXkmoHngFLh7NZtLPfHgbUA3bxp3VMTJphqYs65qVe5ox45A1NSZ) |
| Comeback, RUMORS / SOL | 2026-12-08 23:06 to 23:30 | [25iF4My9…](https://solscan.io/tx/25iF4My9Khb8CbUs3SL3M3sikPNLvWqMdSvN2nT1UZ4P6uR1D7azjiTXw45oAWpQowJRCAaoprcWr3idTj2QjiEu) |

The reports are on Solana **mainnet**, signed by the On Comms wallet `E3PsBDn26EYavoxU72EdrF68tqM6kUsdrJ4cFmjzHmnZ`.

These three reports were written on 2026-12-10, 21 to 47 hours after the windows they cover, when the samples were prepared (`verify` prints the time). A clip made on the site normally gets its report within seconds of becoming playable. The one in section 9 (older code) was written 26 seconds after its window closed; the one in section 1 (current code, where the window ends 60 seconds before the request) 93 seconds after. Four older clips got theirs a day late; see Known limits.

## 3. Detection is deterministic

```
npm test -- detect
```

Expected: all tests pass. One test per file in `records/` re-runs detection and requires the result to be byte-identical to the stored list in `events/`.

The detector has two versions. A trade record says which one reads it, and the record's hash covers that field. The stored windows, and every clip made before versions existed, are version 1, so their event lists and hashes come out exactly as they did when their reports were written. New records are version 2 (`npm test -- order` covers what changed: nothing version 2 states depends on the order of trades inside one block, which the data does not give).

## 4. No number is invented

```
npm test -- numbers
npm test -- check
```

Expected: `numbers` passes 3 tests, one per sample clip, each checking every published line against the facts of its event, re-derived from the trade record. `check` passes all its tests; they pin the rules below one by one.

The same check runs inside `npm run verify` for any clip, including clips made on the site (step 5 in section 1).

The rules every clip has been held to:

- an exact number must equal a fact of that event;
- a rounded number needs a word such as "nearly" or "over", must be within 5% of a fact, and must round the right way;
- a clock time must be the event's own time;
- a line must state at least one of its event's numbers, unless the event has none;
- no number spelled out in words.

Added for new clips (detector version 2):

- a number is rejected when the nearest direction word, buy or sell word, or added or removed word in its part of the sentence says the opposite of the fact it matches;
- bounds are rejected ("at least 120", "under 120", "120 or more"), and so are quantity words ("doubled", "most", "a third");
- "kick-off" may be said only on the kick-off event, "full time" and "final whistle" only on the full-time event;
- wording that relates one event to another is rejected ("same second", "biggest yet");
- a line has at most 14 words and 80 characters.

Tightened on 2026-12-12 after an audit showed wrong lines that passed (each has a test in `tests/check.test.ts`):

- a plain number must count what its fact counts: trades are not wallets, and minutes are not seconds ("300 wallets bought" fails when 300 is the number of buy trades);
- a word after a number may not change what it is ("45 percent", "12 times", "12-fold", "$950 K", "3.5 hours", "5:28 pm"), a sign may not stand in front of it ("+12%"), and two numbers may not stand side by side ("12 000");
- only the digits 0 to 9 and Latin letters are accepted, and no character that cannot be seen;
- a rise or a fall stated in another part of the line is held against a number whose own part says nothing either way, and a denied word counts as its opposite ("not down 12%" fails for a fall);
- the two shares of a flip may not be stated the other way round;
- "no sellers", "not a single buyer" and the like are rejected where the event's counts could show otherwise;
- more words for people, motives and advice are rejected (section 5).

The one clip made under the version 2 rules before this (`mmxke68id446e`) passes the tightened rules, and so does the plain sentence for every event in every stored record (119 of 119).

A line that fails is rewritten by the model up to twice. If it still fails it is replaced by a plain sentence built by code from the event's facts, which must pass the same check; only if that fails is the line dropped. Older clips are checked under the rules they were written under, so the samples still pass.

Known limits:

- The direction, side and unit rules look for listed words near the number. A wrong meaning stated with words that are not on the list can still pass, and a true line can be rejected and cost a rewrite.
- The check does not know which of two facts of the same kind a number is meant as. "One wallet made 197 trades" passes when 197 is the total of all trades and the wallet made 50, because 197 is a count of trades in that event's facts.
- The three samples, and the clips made on the site before version 2, are held to the first rules only (the first list above). Those rules have no direction check, and those clips' captions are not in the onchain report, so a sample caption reworded to say "up" for a fall would still pass with the `NOTE`. The captions that ship are checked by `npm test -- numbers`.
- The tightened rules have been run against the live model on one clip (`mmxkgv7lrb865`, made on 2026-12-12 after they were deployed): all 7 lines were kept and it ends `VERIFIED`. One clip does not show how many rewrites the rules cost on average.
- The version 2 rules have been run against the live model on one clip (section 1, `mmxke68id446e`): all 7 lines were kept. One clip does not show how many lines the rules cost on average.

## 5. No line names a person or a motive

```
npm test -- claims
```

Expected: 9 tests pass. Lines that say who a wallet belongs to, what anyone intended, or what to do next are rejected ("dev", "insiders", "rug", "deliberate", "you should sell"). No published sample line contains one. New clips are held to a longer list ("deployers", "whale", "sniped", "pump and dump", "to the moon", "buy the dip"); `npm test -- check` covers it. It is a list of words: a claim made with words that are not on it passes.

## 6. CoinGecko data at work

Every trade, candle and pool detail in the samples comes from the CoinGecko onchain API; the endpoints are listed in the README. Each clip page has a "Data by CoinGecko API" section that shows, from the clip's own trade record, how many trades were fetched, which endpoints they came from and when. The live site refuses to make clips without a CoinGecko key.

Each sample was built from about 6,000 trades:

| Clip | Trades in window | Wallets buying / selling |
|---|---|---|
| Collapse, CAT | 5,432 | 1,011 / 1,103 |
| Pump, QEPE | 5,410 | 1,267 / 849 |
| Comeback, RUMORS | 5,985 | 1,195 / 1,131 |

## 7. Make a clip yourself

On the live site, paste a Solana token mint or pool address, or pick a trending pool, choose the last 5, 15, 30 or 60 minutes, and press **Call the match**.

How long it takes is recorded by the server for every clip:

```
npm run timing
```

Expected: a table of the last clips made on the live site, with the seconds each took.

The figures so far, read on 2026-12-11 from the seven clips made through the form (35 to 634 trades each): the clip was playable after a median of 24.2 seconds of work (worst 45.4). For the five of them whose video was rendered once, both MP4 files were ready after a median of 140.2 seconds (worst 158.6). The other two were rendered a second time and the server kept only the later, slower figure (199.5 and 259.0 seconds); later renders are now timed apart from the first.

These seven clips were made by the earlier version of the code. The current version (detector version 2, the stricter number check, a separate queue for video, more video compression) has been timed on one clip, made on 2026-12-12 with `npm run timing -- --new`: 1,942 trades in a 15 minute window, playable after 34.2 seconds, both MP4 files ready after 152.2 seconds (153.4 as seen from the machine that asked). A second one, made the same day after the audit fixes (415 trades), was playable after 23.1 seconds and had both MP4 files after 127.7 seconds. With these two the table gives a median of 24.2 seconds to playable over nine clips (worst 45.4).

The "both MP4s" column printed today is higher for the older clips than the figures above (median 199.5, worst 259.0): their videos were rendered again when the look of the video changed, and those clips kept the later figure. Only the two newest clips' figures are from the current code.

Times exclude waiting behind other clips: clips are made one at a time.

`npm run timing -- --new` makes a fresh clip and times it from your machine. It uses one of your tries for the day.

To run the whole thing locally you need your own keys in `.env`; the README says which.

## 8. The samples rebuild with no keys

```
npm run demo -- --no-site
```

Expected: three blocks starting `OK`, each ending

```
     number check: every line passes
     clip data:    identical to the shipped clip.json
     audio:        identical to the shipped audio.wav
```

For each sample it detects the events again from the stored trade record, runs the stored script through the number check, lays the clip out from the stored line timings, and mixes the crowd under the stored voice. The result has to equal the files in `samples/` byte for byte. The script's wording and the voice are not remade: those need a model key and a speech key. Without `--no-site` it then starts the site locally (`next dev`) and prints the three clip links.

## 9. Liquidity is read from Solana, not only from the API

Two stored windows show it. Both commands read Solana mainnet RPC live.

```
npm run liquidity -- --record records/pull-demoncoin.json
```

Expected: two events.

```
2026-12-10 22:29:26  add        199002000 tokens, about $11234.7
2026-12-10 22:30:01  remove     164602000 tokens, about $11891.2
```

A pool is created, and 35 seconds later most of its liquidity leaves in one transaction (`5QbJbvjr…`). This is a PumpSwap pool, which CoinGecko's `liquidity_events` endpoint covers, so the stored record holds CoinGecko's version of the removal too (`records/pull-demoncoin.json`, field `liquidity`): the same transaction, the same second, the same kind, valued at $11,592. The two sources agree on what happened; the dollar values differ by under 3% because the chain reading prices the move from the trades just before it.

The site made a clip of this window 7 minutes after it happened, and its biggest line is the removal: https://oncomms.up.railway.app/clip/mmxi50oaca1d0

```
npm run verify -- https://oncomms.up.railway.app/clip/mmxi50oaca1d0
```

Expected: 20 lines starting `PASS` and the same `NOTE` as in section 1. The last check before `VERIFIED` is the liquidity event:

```
Checking 1 of 1 liquidity event(s) against Solana mainnet
PASS  liquidity remove 5QbJbvjr… is what the chain shows
      pool balance changed by -164601507.416626, LP burned 4135.967746142
```

```
npm run liquidity -- --record records/add-sol-usdc.json
```

Expected: five events starting `2026-12-10 11:34:05  add  2.50516 tokens, about $299.572`. This is a Raydium pool, which the CoinGecko endpoint does not cover, so the record's liquidity came from Solana only (`liquidityCoverage: "rpc"`), and `npm run detect -- records/add-sol-usdc.json` lists `Liquidity added: $300 … [rpc]`.

How it works: the pool account is read to find its LP token and its two vaults. Each LP token transaction in the window is classified by what it did. LP minted and both vaults up is an add. LP burned and both vaults down is a removal. LP burned with the vaults untouched is an LP burn. `npm test -- liquidity` covers each case (8 tests).

Limits, stated plainly:

- Pools with no LP token (Orca, Raydium CLMM, Meteora DLMM, pump.fun bonding curves) are reported as not covered.
- The USD value of a move read from Solana is the picked token's side, times two, at the middle price of the last block of trades before the move's second. Trades flagged as anomalous, and single prints no nearby trade agrees with, are not used.
- A move under $100, or under 0.25% of the window's traded value, does not become an event. That is why four of the five adds above are in the record but not in the event list.
- A scan of 239 new and trending pools over 24 hours (`npm run scan:liquidity`; 87 of them have an LP token, 152 do not) found adds and removals but no LP burn, so the LP burn path is covered by tests on constructed transactions, not by a recorded one.

## 10. The crowd follows the trading

```
npm test -- crowd
```

Expected: 8 tests pass. For each sample they check a roar is cued at the biggest buy and a groan at the biggest sell, and that the crowd level stays between 0 and 1 and changes during the clip. On one sample, with test tones in place of the voice, they check the crowd stays well under the voice and that mixing twice gives the same audio. That the level follows the buyers' share of traded value is how the code works (`src/core/crowd.ts`); no test compares the two.

## 11. Signing a clip

```
npm test -- sign
```

Expected: all tests pass.

How it works. When you start a clip, the site hands your browser a secret, once, and keeps only its hash. On that clip's page, in that browser, **Sign this clip** asks a Solana wallet (it looks for Phantom, Solflare or Backpack) to send a memo transaction carrying the clip's hashes, marked as the author's. The site reads that transaction back from Solana and shows "Called by" only if the memo carries this clip's hashes and pool and is marked as an author signature. The wallet shown is the one that paid for the transaction, and the memo instruction itself must name it as a signer. The first valid signature is kept. `npm run verify -- <clip URL>` checks the author's memo as well when a clip has one.

What that means:

- Only the browser that made a clip can sign it, and only until its site data is cleared. The three samples, and clips made before this was added, cannot be signed.
- "Called by" shows that a wallet signed this clip's hashes from the browser that made the clip. It does not show who the person is.

What the tests cover: the memo comparison (a memo for another clip, a missing author mark, the site's own report sent back as a signature, the caption hash), the secret, the limit on signing requests, both sign requests being refused without the secret before anything is read from Solana, the first author being kept, and the two shapes browser wallets answer in.

Run with real wallets on 2026-12-12: two clips on the live site were signed from the browsers that made them, on Solana mainnet.

| Clip | Called by | Author memo |
|---|---|---|
| BEAT / SOL, `mmxkiiqc57aa3` | `3MAwd5P8DF4C7Dxe72WzW4JY8NeBsryuEho6Biac7mRX` | [kyn59jTz…](https://solscan.io/tx/kyn59jTzsLNfMX3vPL7HMQBemQtntbN4y2QkcJhZ1S4UCNYR7NFgfBPF6ufhSdFH4fmpFJn4Svpsw1guEQkkq23) |
| CALYPSO / ANT, `mmxkgv7lrb865` | `cN6rqpSjX9hsKbqGT2PYa2mEPWCvPz2qcyVPPSPELSW` | [2h363Vbs…](https://solscan.io/tx/2h363VbsQ4MVFkUkGCE5Ya8VdBLYtPffNvsD5nn3wwJby46DPJU6eKhhk1gUZovYvbDoFDtasnK7bdyUyi5fknyr) |

```
npm run verify -- https://oncomms.up.railway.app/clip/mmxkiiqc57aa3
```

Expected, among the `PASS` lines and before `VERIFIED`:

```
PASS  Author memo carries the same hashes and is signed by the "called by" wallet
      3MAwd5P8DF4C7Dxe72WzW4JY8NeBsryuEho6Biac7mRX
```

Both clips end `VERIFIED`, and each clip page shows its wallet under "Called by". Which wallet apps were used was not recorded, so it is not known whether all three wallets the page looks for work.

## Known limits

- **The samples' opening lines.** All three samples open with "Kick-off" on a big buy that came 37 seconds to 6 minutes after the window opened (for example "Kick-off on CAT, and one wallet opens the scoring with a $868 buy", linked to a buy at 23:31:11 in a window that opens at 23:25:00). The number in each line is right; the word "kick-off" is not. The current rules reject that wording, and a new clip opens with its own kick-off event. The samples are kept as they are because their reports are already on Solana.
- **Captions of older clips are not in the onchain report.** See the `NOTE` in section 1.
- **The number check works on listed words.** See section 4.
- **Liquidity moves that share a transaction with a swap.** A move is sized from the change in the pool's balance over the whole transaction. If the same transaction also swaps in that pool, the move is sized too small, or not seen at all; a deposit of one token only is not seen either. No such transaction is in the stored windows.
- **What `verify` does not re-derive for liquidity.** The dollar value of a liquidity move, and the share of all LP tokens in an LP burn, are spoken from the record and not recomputed. A spoken liquidity move on a pool with no LP token (Meteora DAMM v2, where the move comes from CoinGecko) cannot be read back, so such a clip would end `NOT VERIFIED`. None has been made.
- **Spoken times on the hour.** 17:00:14 is voiced as "seventeen hundred and fourteen seconds", which can be heard as a count of seconds. The caption shows 17:00:14.
- **Runs in new clips are certain runs, not always the longest.** The order of trades inside one block is not in the data, so a block holding both buys and sells ends a run.
- **Clip length.** The nine clips made on the site so far run from 18.6 to 55.4 seconds. The shortest has 4 lines, because few events qualified. The three samples run 44.5 to 51.6 seconds.
- **The window is the last 5, 15, 30 or 60 minutes.** The site does not offer a window in the past; `npm run record -- --from … --to …` does, with a paid CoinGecko key. A live window ends 60 seconds before the request, so trades the data provider has not listed yet are not missing from its last seconds. Whether 60 seconds is always enough has not been measured.
- **Daily limits.** By default a visitor can start 3 new clips a day, and the site makes 40 a day in total. A clip that fails does not count against the visitor, but tries are counted too: 15 a day for one visitor and 200 a day for the whole site, whether or not they were given back. A new clip is refused while 6 are already waiting. A visitor is told apart by the address the host reports; whether a request can fake that address on the live host has not been tested.
- **Two older clips on the live site do not verify:** `mmxi3hs8856ca`, whose report was written to devnet (it passes with `--cluster devnet`), and `mmxhnmevj982c`, which has a line that states no number. The other seven verify. Three of those had no report until the current code was deployed: the server wrote the missing reports when it started (one on its second try), and all three now end `VERIFIED`.

## What was run, and what was not

Run on 2026-12-11 against the code as it is in this repo, on Windows with Node 24:

- `npm test`: all tests pass, with no keys and no network (336 then; 367 in 22 files now). Six of them run the container start script and need `sh`; where there is none (plain Windows PowerShell) they are skipped and 361 pass.
- `npm run verify` on all three samples and on the live clip in section 9: `VERIFIED`, with the output shown above.
- `npm run demo -- --no-site`, `npm run hash`, both `npm run liquidity` commands and `npm run timing`: the output shown above.

Run on 2026-12-12 against the live site, which runs the code in this repo:

- One clip made end to end by the current code (`npm run timing -- --new`): detector version 2, the live model and voice, and a match report on mainnet that carries the caption hash. `npm run verify` on it ends `VERIFIED` (section 1).
- Both of its MP4 files were rendered and downloaded: 3.3 MB (9:16) and 3.4 MB (16:9) for 40.8 seconds. Its link preview image was fetched from the running server and looked at.
- `npm run verify` on six older clips on the site: four end `VERIFIED`, two fail as listed under Known limits.
- `npm test`, 25 times in a row: 336 tests pass each time. Two tests of the clip queue used to fail now and then because of their own timing; that is fixed in the tests, and the code they test did not change.

Audit on 2026-12-12, after the repo was made public:

- From a fresh clone of the public repo: `npm install`, `npm test`, `npm run typecheck`, `npm run build`, `npm run hash`, `npm run demo -- --no-site`, each per-topic test command in this document, `npm run verify` on the three samples and on the two live clips in sections 1 and 9, and both `npm run liquidity` commands. All gave the output shown above. The built site was started with no keys and every page and endpoint was requested.
- Three independent reviews: of what a visitor can reach, of the core logic, and of every statement in the three documents against the code. What they found and what was changed:
  - `verify` failed honest trades on pools whose vaults are not owned by the pool address (Raydium): it now reads the vaults the pool account names. 8 of 8 trades from `records/add-sol-usdc.json` pass with the change; 7 of those 8 failed before.
  - `verify` did not compare the pool name, the exchange, the other token, the exact window, the chart bars or the order of the lines with the record. It does now, and all three samples and all eight live clips still give the same result as before.
  - Wrong captions that passed the fact check: see "Tightened on 2026-12-12" in section 4.
  - No way was found to read or write files, to get a secret, to make more than 40 paid clips a day, or to forge a signature. Added: a limit on tries for the whole site, a size limit on request bodies, and link preview images that are drawn once.
  - Statements in the documents that were wrong or too strong were corrected.
- The fixes were deployed the same day. On the live site afterwards: a request body of 200 KB is refused, a clip's link preview image is served from memory with a one-day cache time, the pages link to this repo, and a fresh clip (`mmxkgv7lrb865`, CALYPSO / ANT, 415 trades) was playable after 23.1 seconds, had both MP4s after 127.7 seconds, kept all 7 lines under the tightened rules and ends `VERIFIED` with 21 lines starting `PASS`.

Not tested yet:

- The MP4s of the current look were not watched: picture quality, and fonts for token names in non-Latin scripts and emoji.
- The Docker image runs the live site, but whether the server there runs as a user other than root was not checked.
- The current pages in a real browser: the player's control bar, full screen and the layout on a short screen.
- Signing with each of the three wallets the page looks for (Phantom, Solflare, Backpack): two clips were signed with real wallets (section 11), but which wallet apps were used was not recorded.
- Speed of the current code beyond the two clips in section 7.
- A speech service other than the one the site uses.
