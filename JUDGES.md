# On Comms: check every claim yourself

Live site: https://oncomms.up.railway.app

Each claim below has a command you can run and the result to expect. Everything except the last section runs from a fresh clone with no API keys.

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
| Collapse, CAT / SOL | 2026-12-09 23:25 to 23:55 | [My12r3Lg…](https://solscan.io/tx/My12r3LgCv3mu1YjR35B89SuLsPPnVs6CinWJzH8oWx4AG47ngh9ABycgCCSLE1Q7vedssouHqu812utZ6aJq9b?cluster=devnet) |
| Pump, QEPE / WBTC | 2026-12-10 00:15 to 00:45 | [4cW7xQHE…](https://solscan.io/tx/4cW7xQHEkMTGBsQi55hh4rgKBD2yzL5Gyw7yFzs17hm4hpeMnHrr3Ts5J6paDZWPaTsBAteb2p9ypdHEuMtUp9JY?cluster=devnet) |
| Comeback, RUMORS / SOL | 2026-12-08 23:06 to 23:30 | [3KZHUixT…](https://solscan.io/tx/3KZHUixTjx1azWW6bj8GcX9YNq2SAD3gGnkx2GjHzeTavTWyvjBYtB9Jh5gZQX7EmtH2VwrB3xMy4F4puqrEyEEE?cluster=devnet) |

The reports are on Solana **devnet**, signed by `E3PsBDn26EYavoxU72EdrF68tqM6kUsdrJ4cFmjzHmnZ`. The trades they describe are on mainnet.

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

On the live site, paste a Solana token mint or pool address, or pick a trending pool, and press **Call the match**. In one measured run (TWO / SOL, last 15 minutes, 519 trades) the clip was playable 25 seconds after the request and both MP4 files were ready 119 seconds after that.

To run the whole thing locally you need your own keys in `.env` (see `.env.example`): CoinGecko, a model key for the script, and a speech key.

## What is not built

- Match reports are on devnet, not mainnet.
- Liquidity events are fetched and detected, but none fell inside a sample window, so no sample clip has a liquidity line.
- Reading liquidity moves and LP burns from Solana RPC, and signing a clip with the author's wallet, are designed in `BUILD_PLAN.md` but not built.
