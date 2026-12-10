/**
 * Create the On Comms wallet, or show the one already set.
 *
 *   npm run wallet            # show the address and balance
 *   npm run wallet -- --new   # create a wallet and add it to .env
 *   npm run wallet -- --fund  # ask the devnet faucet for SOL
 *
 * The secret key is written to .env and is never printed.
 */
import { appendFile } from 'node:fs/promises';
import { Connection, Keypair, LAMPORTS_PER_SOL } from '@solana/web3.js';
import bs58 from 'bs58';
import { cluster, loadWallet, rpcUrl } from '../core/report';
import { loadEnv, parseArgs } from './args';

await loadEnv();
const args = parseArgs(process.argv.slice(2));
let wallet = loadWallet();

if (args.new) {
  if (wallet) {
    console.error(`A wallet is already set (${wallet.publicKey.toBase58()}). Remove ONCOMMS_WALLET_SECRET from .env first to replace it.`);
    process.exit(1);
  }
  wallet = Keypair.generate();
  await appendFile('.env', `\nONCOMMS_WALLET_SECRET=${bs58.encode(wallet.secretKey)}\n`);
  console.log('Created a wallet and saved its secret key to .env');
}
if (!wallet) {
  console.error('No wallet set. Run: npm run wallet -- --new');
  process.exit(1);
}

const c = cluster();
const connection = new Connection(rpcUrl(c), 'confirmed');
console.log(`address  ${wallet.publicKey.toBase58()}`);
console.log(`cluster  ${c}`);
if (args.fund) {
  if (c !== 'devnet') {
    console.error('The faucet only exists on devnet. Send SOL to the address above.');
    process.exit(1);
  }
  try {
    const sig = await connection.requestAirdrop(wallet.publicKey, LAMPORTS_PER_SOL);
    const latest = await connection.getLatestBlockhash();
    await connection.confirmTransaction({ signature: sig, ...latest }, 'confirmed');
    console.log('Faucet sent 1 SOL');
  } catch {
    console.error('The RPC faucet refused. Request devnet SOL for the address above at https://faucet.solana.com');
  }
}
console.log(`balance  ${(await connection.getBalance(wallet.publicKey)) / LAMPORTS_PER_SOL} SOL`);
