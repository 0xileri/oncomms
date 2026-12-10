/**
 * How long the site takes to make a clip, as measured.
 *
 *   npm run timing                       # the last 10 clips made on the live site
 *   npm run timing -- --runs 5           # the last 5
 *   npm run timing -- --new              # also make one fresh clip now and time it from here
 *   npm run timing -- --url http://localhost:3000
 *
 * "Playable" is when the clip can be watched on its page. "MP4" is when both
 * video files are ready. Times recorded by the server exclude time spent
 * waiting behind other clips; the fresh run is timed from this machine and
 * includes everything.
 */
import { parseArgs } from './args';

const args = parseArgs(process.argv.slice(2));
const base = String(args.url ?? 'https://oncomms.up.railway.app').replace(/\/$/, '');
const runs = Number(args.runs ?? 10);

interface Run {
  id: string;
  createdAt: number;
  trades: number | null;
  playableSeconds: number;
  mp4Seconds: number | null;
}

const median = (values: number[]): number => {
  const s = [...values].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const fmt = (n: number): string => `${n.toFixed(1)}s`;

if (args.new) {
  const trending = (await (await fetch(`${base}/api/trending`)).json()) as { pools: { address: string; name: string }[] };
  const pool = trending.pools[0];
  if (!pool) throw new Error('No trending pool to try');
  const started = Date.now();
  const made = (await (
    await fetch(`${base}/api/clips`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address: pool.address, minutes: 15 }) })
  ).json()) as { id?: string; error?: string };
  if (!made.id) throw new Error(made.error ?? 'The site refused to start a clip');
  console.log(`Fresh run: ${pool.name}, clip ${made.id}`);
  let playable = 0;
  for (;;) {
    await new Promise((r) => setTimeout(r, 1000));
    const s = (await (await fetch(`${base}/api/clips/${made.id}/status`)).json()) as { stage: string; message: string; video: Record<string, string> };
    const elapsed = (Date.now() - started) / 1000;
    if (s.stage === 'failed') throw new Error(`The clip failed: ${s.message}`);
    if (!playable && ['reporting', 'rendering', 'done'].includes(s.stage)) {
      playable = elapsed;
      console.log(`  playable after ${fmt(elapsed)}`);
    }
    if (s.stage === 'done') {
      console.log(`  both MP4s after ${fmt(elapsed)}${s.video.portrait === 'ready' ? '' : ' (video not rendered)'}\n`);
      break;
    }
  }
}

const body = (await (await fetch(`${base}/api/timings?limit=${runs}`)).json()) as { runs: Run[] };
if (body.runs.length === 0) {
  console.log('No clips have been made on this site yet.');
  process.exit(0);
}
console.log(`Last ${body.runs.length} clips made on ${base}\n`);
console.log('made (UTC)           trades   playable   both MP4s   clip');
for (const r of body.runs) {
  const when = new Date(r.createdAt * 1000).toISOString().slice(0, 19).replace('T', ' ');
  console.log(`${when}  ${String(r.trades ?? '-').padStart(6)}   ${fmt(r.playableSeconds).padStart(8)}   ${(r.mp4Seconds === null ? '-' : fmt(r.mp4Seconds)).padStart(9)}   ${r.id}`);
}
const playable = body.runs.map((r) => r.playableSeconds);
const mp4 = body.runs.map((r) => r.mp4Seconds).filter((n): n is number => n !== null);
console.log(`\nplayable   median ${fmt(median(playable))}, worst ${fmt(Math.max(...playable))}`);
if (mp4.length > 0) console.log(`both MP4s  median ${fmt(median(mp4))}, worst ${fmt(Math.max(...mp4))}`);
