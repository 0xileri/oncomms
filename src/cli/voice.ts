/**
 * Voice a saved script.
 *
 *   npm run voice -- scripts/my-window.script.json
 *
 * Speaks each line, joins them into one take, and saves
 * audio/<name>.wav plus audio/<name>.timings.json.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { Script } from '../core/script';
import { joinLines, speak, toWav, trimSilence } from '../core/voice';
import { loadEnv, parseArgs } from './args';

await loadEnv();
const args = parseArgs(process.argv.slice(2));
const file = args._[0];
if (!file) {
  console.error('Usage: npm run voice -- scripts/<name>.script.json [--model id] [--voice name] [--suffix label]');
  process.exit(1);
}
const script = JSON.parse(await readFile(file, 'utf8')) as Script;
const opts = { model: args.model as string | undefined, voice: args.voice as string | undefined };

const parts = [];
for (const line of script.lines) {
  const pcm = trimSilence(await speak(line.spoken, opts));
  parts.push({ eventId: line.eventId, pcm });
  console.log(`${(pcm.samples.length / pcm.sampleRate).toFixed(1).padStart(5)}s  ${line.caption}`);
}
const { pcm, timings } = joinLines(parts);

await mkdir('audio', { recursive: true });
const name = basename(file, '.script.json') + (args.suffix ? `-${args.suffix}` : '');
await writeFile(`audio/${name}.wav`, toWav(pcm));
await writeFile(`audio/${name}.timings.json`, JSON.stringify(timings, null, 1) + '\n');
console.log(`\n${(pcm.samples.length / pcm.sampleRate).toFixed(1)}s total, saved audio/${name}.wav and audio/${name}.timings.json`);
