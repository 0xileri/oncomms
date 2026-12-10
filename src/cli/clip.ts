/**
 * Assemble a clip from a record, its script and its voiced audio.
 *
 *   npm run clip -- my-window [--audio-suffix fish]
 *
 * Reads records/<name>.json, scripts/<name>.script.json and
 * audio/<name>[-suffix].wav + .timings.json, and writes
 * samples/<name>/clip.json and samples/<name>/audio.wav.
 */
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { buildClip } from '../core/clip';
import type { Script } from '../core/script';
import type { TradeRecord } from '../core/types';
import type { TimedLine } from '../core/voice';
import { parseArgs } from './args';

const args = parseArgs(process.argv.slice(2));
const name = args._[0];
if (!name) {
  console.error('Usage: npm run clip -- <name> [--audio-suffix label]');
  process.exit(1);
}
const audioName = name + (args['audio-suffix'] ? `-${args['audio-suffix']}` : '');
const record = JSON.parse(await readFile(`records/${name}.json`, 'utf8')) as TradeRecord;
const script = JSON.parse(await readFile(`scripts/${name}.script.json`, 'utf8')) as Script;
const timings = JSON.parse(await readFile(`audio/${audioName}.timings.json`, 'utf8')) as TimedLine[];

const clip = buildClip(name, record, script, timings, `/api/clips/${name}/audio`);
await mkdir(`samples/${name}`, { recursive: true });
await writeFile(`samples/${name}/clip.json`, JSON.stringify(clip, null, 1) + '\n');
await copyFile(`audio/${audioName}.wav`, `samples/${name}/audio.wav`);
console.log(`Saved samples/${name}/clip.json: ${clip.lines.length} lines, ${clip.bars.length} bars of ${clip.barSeconds}s, ${clip.durationSeconds}s long`);
