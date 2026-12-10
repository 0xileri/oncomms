import { describe, expect, it } from 'vitest';
import { checkLine } from '../src/core/check';
import { detect } from '../src/core/detect';
import { factsFor } from '../src/core/facts';
import { lpEffect, type PoolAccounts } from '../src/core/liquidity';
import type { LiquidityEvent, Trade, TradeRecord } from '../src/core/types';

const T0 = 1_800_000_000;
const TOKEN = 'TokenMint1111111111111111111111111111111111';
const SOL = 'So11111111111111111111111111111111111111112';
const accounts: PoolAccounts = { lpMint: 'LpMint', lpDecimals: 6, tokenVaults: ['VaultToken'], counterVaults: ['VaultSol'] };

type Tx = Parameters<typeof lpEffect>[0];

/** A parsed transaction: LP instructions, and the pool vaults before and after. */
function tx(lp: { type: string; amount: string }[], vaults: { token: [number, number]; sol: [number, number] } | null): Tx {
  const balance = (accountIndex: number, mint: string, whole: number) => ({ accountIndex, mint, uiTokenAmount: { amount: String(Math.round(whole * 1e6)), decimals: 6 } });
  return {
    slot: 1,
    blockTime: T0,
    meta: {
      err: null,
      preTokenBalances: vaults ? [balance(1, TOKEN, vaults.token[0]), balance(2, SOL, vaults.sol[0])] : [],
      postTokenBalances: vaults ? [balance(1, TOKEN, vaults.token[1]), balance(2, SOL, vaults.sol[1])] : [],
      innerInstructions: [{ instructions: lp.map((i) => ({ program: 'spl-token', parsed: { type: i.type, info: { mint: 'LpMint', amount: i.amount } } })) }],
    },
    transaction: {
      message: {
        accountKeys: [
          { pubkey: 'Sender', signer: true },
          { pubkey: 'VaultToken', signer: false },
          { pubkey: 'VaultSol', signer: false },
        ],
        instructions: [],
      },
    },
  };
}

describe('liquidity read from Solana', () => {
  it('LP minted and both vaults up is an add', () => {
    const e = lpEffect(tx([{ type: 'mintTo', amount: '5000000' }], { token: [1000, 1500], sol: [10, 15] }), accounts);
    expect(e).toMatchObject({ kind: 'add', minted: 5, burned: 0, tokenChange: 500, counterChange: 5, wallet: 'Sender' });
  });

  it('LP burned and both vaults down is a removal', () => {
    const e = lpEffect(tx([{ type: 'burn', amount: '2000000' }], { token: [1000, 800], sol: [10, 8] }), accounts);
    expect(e).toMatchObject({ kind: 'remove', burned: 2, tokenChange: -200 });
  });

  it('LP burned with the vaults untouched is a burn', () => {
    expect(lpEffect(tx([{ type: 'burnChecked', amount: '7000000' }], null), accounts)).toMatchObject({ kind: 'burn', burned: 7, tokenChange: 0, counterChange: 0 });
  });

  it('a swap, an LP transfer, or a mint and burn in one transaction is not a liquidity event', () => {
    expect(lpEffect(tx([], { token: [1000, 900], sol: [10, 11] }), accounts).kind).toBeNull();
    expect(lpEffect(tx([{ type: 'transfer', amount: '5' }], null), accounts).kind).toBeNull();
    expect(lpEffect(tx([{ type: 'mintTo', amount: '5' }, { type: 'burn', amount: '5' }], { token: [0, 1000], sol: [0, 10] }), accounts).kind).toBeNull();
  });

  it('ignores mints and burns of other tokens', () => {
    const other = tx([{ type: 'burn', amount: '7000000' }], null);
    other.meta!.innerInstructions![0]!.instructions[0]!.parsed!.info!.mint = 'SomeOtherMint';
    expect(lpEffect(other, accounts).kind).toBeNull();
  });
});

describe('LP burn event', () => {
  const trades: Trade[] = Array.from({ length: 60 }, (_, i) => ({
    id: `t${i}`,
    sig: `sig${i}`,
    ts: T0 + i * 2,
    block: i,
    wallet: `w${i}`,
    side: i % 2 ? 'sell' : 'buy',
    tokenAmount: 1000,
    usd: 5 + (i % 7),
    priceUsd: 0.001,
    anomalous: false,
  }));
  const burn: LiquidityEvent = { sig: 'burnsig', ts: T0 + 40, wallet: 'LP', kind: 'burn', usd: 0, source: 'rpc', lpAmount: 1250000, lpSharePct: 62.5 };
  const record: TradeRecord = {
    version: 1,
    network: 'solana',
    pool: { address: 'Pool1111', name: 'TEST / SOL', dex: 'raydium', createdAt: null },
    token: { address: TOKEN, symbol: 'TEST' },
    counterToken: { address: SOL, symbol: 'SOL' },
    window: { from: T0, to: T0 + 118 },
    trades,
    candles: [],
    liquidity: [burn],
    liquidityCoverage: 'rpc',
    source: { api: 'geckoterminal-public', fetchedAt: T0, windowShortened: false, candleSeconds: 60 },
  };

  it('is detected, timed to the second, linked to its transaction and kept for the clip', () => {
    const list = detect(record);
    const e = list.events.find((x) => x.type === 'lp_burn')!;
    expect(e.ts).toBe(T0 + 40);
    expect(e.sigs).toEqual(['burnsig']);
    expect(e.data).toMatchObject({ lpTokens: 1250000, sharePct: 62.5, source: 'rpc' });
    expect(list.selected).toContain(e.id);
  });

  it('gives the script its numbers, and the number check holds a line to them', () => {
    const e = detect(record).events.find((x) => x.type === 'lp_burn')!;
    const facts = factsFor(e, 'TEST');
    expect(facts.facts).toEqual({ 'LP tokens burned': '1,250,000', 'share of all LP tokens': '62.5%' });
    expect(checkLine('62.5% of the LP tokens, burned in a single transaction!', facts).ok).toBe(true);
    expect(checkLine('80% of the LP tokens, burned in a single transaction!', facts).ok).toBe(false);
  });

  it('leaves the share out when it could not be worked out', () => {
    const { lpSharePct: _, ...noShare } = burn;
    const e = detect({ ...record, liquidity: [noShare] }).events.find((x) => x.type === 'lp_burn')!;
    expect(factsFor(e, 'TEST').facts).toEqual({ 'LP tokens burned': '1,250,000' });
  });
});
