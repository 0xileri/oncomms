# On Comms: check every claim yourself

Live site: https://oncomms.up.railway.app

Each claim below has a command you can run and the result to expect. All of them run from a fresh clone with no API keys. Only making a new clip locally needs keys.

```
git clone https://github.com/0xileri/oncomms && cd oncomms
npm install
```

## 1. Every line comes from real trades

```
npm run verify -- collapse-cat
```

Expected: 10 lines starting `PASS`, then `VERIFIED: every check passed.`

What it checks, trusting nothing the site says:

1. The SHA-256 of the stored trade record equals the hash in the clip.
2. Event detection, re-run on that record, gives an event list with the hash in the clip.
3. Each of the 7 commentary lines points at one of those events and its transactions.
4. The memo transaction on Solana carries the same two hashes and the pool address.
5. That transaction is signed by the On Comms wallet.
6. Five trades, fetched from Solana mainnet RPC: each succeeded, has the recorded block time, includes the pool, was signed by the recorded wallet, and moved the recorded amount of the token out of the pool (a buy) or into it (a sell).

The same command works for the other samples (`pump-qepe`, `comeback-rumors`), for more trades (`--trades 12`), and for any clip made on the site:

```
npm run verify -- https://oncomms.up.railway.app/clip/<id>
```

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

## 3. Detection is deterministic

```
npm test -- detect
```

Expected: all tests pass. One test per file in `records/` re-runs detection and requires the result to be byte-identical to the stored list in `events/`.

## 4. No number is invented

```
npm test -- numbers
```

Expected: 3 tests pass, one per sample clip. Each published line is checked against the facts of its event, re-derived from the trade record:

- an exact number must equal a fact of that event;
- a rounded number needs a word such as "nearly" or "over", must be within 5% of a fact, and must round the right way;
- a clock time must be the event's own time;
- a line must state at least one of its event's numbers.

Known limit: the check confirms a number belongs to the event, not that it is attached to the right noun in the sentence.

## 5. No line names a person or a motive

```
npm test -- claims
```

Expected: 9 tests pass. Lines that say who a wallet belongs to, what anyone intended, or what to do next are rejected ("dev", "insiders", "rug", "deliberate", "you should sell"). No published sample line contains one.

## 6. CoinGecko data at work

Every trade, candle and pool detail comes from the CoinGecko onchain API; the endpoints are listed in the README. Each sample was built from about 6,000 trades:

| Clip | Trades in window | Wallets buying / selling |
|---|---|---|
| Collapse, CAT | 5,432 | 1,011 / 1,103 |
| Pump, QEPE | 5,410 | 1,267 / 849 |
| Comeback, RUMORS | 5,985 | 1,195 / 1,131 |

## 7. Make a clip yourself

On the live site, paste a Solana token mint or pool address, or pick a trending pool, and press **Call the match**.

How long it takes is recorded by the server for every clip:

```
npm run timing
```

Expected: a table of the last clips made on the live site. When this was written, over five clips of 35 to 634 trades, the clip was playable after a median of 23.0 seconds of work (worst 45.4) and both MP4 files were ready after a median of 143.0 seconds (worst 163.2). `npm run timing -- --new` makes a fresh clip and times it from your machine; it uses one of the day's 25 clips.

To run the whole thing locally you need your own keys in `.env` (see `.env.example`): CoinGecko, a model key for the script, and a speech key.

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

For each sample it detects the events again from the stored trade record, runs the stored script through the number check, lays the clip out from the stored line timings, and mixes the crowd under the stored voice. The result has to equal the files in `samples/` byte for byte. Without `--no-site` it then starts the site locally and prints the three clip links.

## 9. Liquidity is read from Solana, not only from the API

Two stored windows show it. Both commands read Solana mainnet RPC live.

```
npm run liquidity -- --record records/pull-demoncoin.json
```

Expected: two events.

```
2026-12-10 22:29:26  add        199002000 tokens, about $12408.4
2026-12-10 22:30:01  remove     164602000 tokens, about $12332.7
```

A pool is created, and 35 seconds later most of its liquidity leaves in one transaction (`5QbJbvjr…`). This is a PumpSwap pool, which CoinGecko's `liquidity_events` endpoint covers, so the stored record holds CoinGecko's version of the removal too (`records/pull-demoncoin.json`, field `liquidity`): the same transaction, the same second, the same kind, valued at $11,592. The two sources agree on what happened; the dollar values differ by 6% because the chain reading prices the move at the last trade.

The site made a clip of this window 7 minutes after it happened, and its biggest line is the removal: https://oncomms.up.railway.app/clip/mmxi50oaca1d0

```
npm run verify -- https://oncomms.up.railway.app/clip/mmxi50oaca1d0
```

Expected: ends with a liquidity check, then `VERIFIED`:

```
Checking 1 liquidity event(s) against Solana mainnet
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
- The USD value of a move read from Solana is the picked token's side at the last trade price, times two.
- A move under $100, or under 0.25% of the window's traded value, does not become an event. That is why four of the five adds above are in the record but not in the event list.
- A scan of 239 new and trending pools over 24 hours (`npm run scan:liquidity`; 87 of them have an LP token, 152 do not) found adds and removals but no LP burn, so the LP burn path is covered by tests on constructed transactions, not by a recorded one.

## 10. The crowd follows the trading

```
npm test -- crowd
```

Expected: 8 tests pass. For each sample they check the crowd roars at the biggest buy and groans at the biggest sell, that its level moves with the buyers' share of traded value, that the voice stays well above it, and that the same clip always gives the same audio.

## 11. Signing a clip

On any clip page, **Sign this clip** asks a Solana wallet (Phantom, Solflare or Backpack) to send a memo transaction carrying the clip's two hashes. The site then reads that transaction back from Solana and only shows "called by" if the hashes, the pool and the signer all match. `npm run verify -- <clip URL>` checks the author's memo as well when a clip has one.

What has been tested: the server side end to end with a keypair standing in for the wallet, including a signature for a different clip being refused. What has not: the click in a browser wallet.

## Known limits

- The number check confirms a number belongs to the event, not that it is attached to the right noun in the sentence.
- Clips run 45 to 52 seconds, depending on how long the numbers take to say.
- New clips are limited to 3 per visitor and 25 in total per day.
