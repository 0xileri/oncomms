/**
 * Detect match events in a recorded window.
 *
 *   npm run detect -- records/my-window.json [--lines 7]
 *
 * Prints the event list and writes it next to the record as events/<name>.events.json.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { hashOf } from '../core/canonical';
import { detect } from '../core/detect';
import { printEventList } from '../core/format';
import type { TradeRecord } from '../core/types';
import { parseArgs } from './args';

const args = parseArgs(process.argv.slice(2));
const file = args._[0];
if (!file) {
  console.error('Usage: npm run detect -- records/<name>.json [--lines 7]');
  process.exit(1);
}
const record = JSON.parse(await readFile(file, 'utf8')) as TradeRecord;
const list = detect(record, { lines: args.lines ? Number(args.lines) : undefined });

console.log(printEventList(list));
console.log('');
console.log(`record hash  ${list.recordHash}`);
console.log(`events hash  ${hashOf(list)}`);

if (args['no-write'] !== 'true') {
  await mkdir('events', { recursive: true });
  const out = `events/${basename(file, '.json')}.events.json`;
  await writeFile(out, JSON.stringify(list, null, 1) + '\n');
  console.log(`saved        ${out}`);
}
