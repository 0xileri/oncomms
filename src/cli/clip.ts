/**
 * Assemble a clip from a record, its script and its voiced audio.
 *
 *   npm run clip -- my-window [--audio-suffix fish] [--no-crowd]
 *
 * Reads records/<name>.json, scripts/<name>.script.json and
 * audio/<name>[-suffix].wav + .timings.json, mixes the crowd under the voice,
 * and writes samples/<name>/clip.json and samples/<name>/audio.wav.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { buildClip } from '../core/clip';
import type { ClipData } from '../core/clip-types';
import { crowdCues, loadCrowdSounds, mixCrowd, readWav } from '../core/crowd';
import { detect } from '../core/detect';
import type { Script } from '../core/script';
import type { TradeRecord } from '../core/types';
import { toWav, type TimedLine } from '../core/voice';
import { parseArgs } from './args';

const args = parseArgs(process.argv.slice(2));
const name = args._[0];
if (!name) {
  console.error('Usage: npm run clip -- <name> [--audio-suffix label] [--no-crowd]');
  process.exit(1);
}
const audioName = name + (args['audio-suffix'] ? `-${args['audio-suffix']}` : '');
const record = JSON.parse(await readFile(`records/${name}.json`, 'utf8')) as TradeRecord;
const script = JSON.parse(await readFile(`scripts/${name}.script.json`, 'utf8')) as Script;
const timings = JSON.parse(await readFile(`audio/${audioName}.timings.json`, 'utf8')) as TimedLine[];

const clip = buildClip(name, record, script, timings, `/api/clips/${name}/audio`);
await mkdir(`samples/${name}`, { recursive: true });

// Keep the match report if this is the same record and event list as before.
try {
  const before = JSON.parse(await readFile(`samples/${name}/clip.json`, 'utf8')) as ClipData;
  if (before.report && before.hashes.record === clip.hashes.record && before.hashes.events === clip.hashes.events) clip.report = before.report;
} catch {
  // First build of this sample.
}

// Mix the crowd under the voice.
const list = detect(record);
const voice = readWav(await readFile(`audio/${audioName}.wav`));
const withCrowd = !args['no-crowd'];
const audio = withCrowd ? mixCrowd(voice, clip, list, await loadCrowdSounds()) : voice;
if (withCrowd) clip.crowd = true;

await writeFile(`samples/${name}/audio.wav`, toWav(audio));
// The voice on its own, so `npm run demo` can mix the clip again with no keys.
await writeFile(`samples/${name}/voice.wav`, toWav(voice));
await writeFile(`samples/${name}/clip.json`, JSON.stringify(clip, null, 1) + '\n');
console.log(`Saved samples/${name}/clip.json: ${clip.lines.length} lines, ${clip.bars.length} bars of ${clip.barSeconds}s, ${clip.durationSeconds}s long`);
for (const cue of withCrowd ? crowdCues(clip, list) : []) console.log(`  crowd ${cue.sound} at ${cue.at.toFixed(1)}s (${cue.why})`);
