import { loadWallet } from '../core/report';

/**
 * What this server is missing to make new clips, as plain sentences. Empty
 * when it can. Checked before a try is counted or anything is spent.
 */
export function configProblems(): string[] {
  const problems: string[] = [];
  const set = (name: string): boolean => Boolean(process.env[name]?.trim());
  if (!set('ONCOMMS_TTS_API_KEY')) problems.push('This server has no speech key, so it cannot make new clips.');
  if (!set('ONCOMMS_LLM_API_KEY') && !set('ANTHROPIC_API_KEY') && !set('ANTHROPIC_AUTH_TOKEN')) {
    problems.push('This server has no key for the script model, so it cannot make new clips.');
  }
  // Without a key the data client falls back to the public GeckoTerminal API, which is for development only.
  if (process.env.NODE_ENV === 'production' && !set('COINGECKO_API_KEY')) {
    problems.push('This server has no CoinGecko key, so it cannot make new clips.');
  }
  return problems;
}

/**
 * Whether the wallet that writes match reports is set and can be read. Never
 * says anything about the secret itself. A missing wallet does not stop new
 * clips; they are made without a match report.
 */
export function walletState(): 'ok' | 'missing' | 'invalid' {
  if (!process.env.ONCOMMS_WALLET_SECRET?.trim()) return 'missing';
  try {
    return loadWallet() ? 'ok' : 'missing';
  } catch {
    return 'invalid';
  }
}
