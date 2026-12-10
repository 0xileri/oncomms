/**
 * Write the commentary script for a recorded window.
 *
 *   npm run script -- records/my-window.json [--lines 7]
 *
 * Prints each caption with its spoken form and saves scripts/<name>.script.json.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { detect } from '../core/detect';
import { utc } from '../core/format';
import { writeScript } from '../core/script';
import type { TradeRecord } from '../core/types';
import { loadEnv, parseArgs } from './args';

await loadEnv();
const args = parseArgs(process.argv.slice(2));
const file = args._[0];
if (!file) {
  console.error('Usage: npm run script -- records/<name>.json [--lines 7]');
  process.exit(1);
}
const record = JSON.parse(await readFile(file, 'utf8')) as TradeRecord;
const list = detect(record, { lines: args.lines ? Number(args.lines) : undefined });
const script = await writeScript(list);

for (const line of script.lines) {
  console.log(`${utc(line.ts)}  ${line.caption}`);
  if (line.spoken !== line.caption) console.log(`          voice: ${line.spoken}`);
}
console.log('');
console.log(`${script.lines.length} lines passed the fact check, ${script.dropped.length} dropped, ${script.attempts} model call(s), model ${script.model}`);
for (const d of script.dropped) console.log(`  dropped ${d.eventId}: ${d.problems.join('; ')}\n    "${d.lastAttempt}"`);

await mkdir('scripts', { recursive: true });
const out = `scripts/${basename(file, '.json')}.script.json`;
await writeFile(out, JSON.stringify(script, null, 1) + '\n');
console.log(`saved ${out}`);
