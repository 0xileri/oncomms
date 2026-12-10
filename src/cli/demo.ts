/**
 * Rebuild the sample clips from the files in this repo, with no keys, and
 * open them on a local copy of the site.
 *
 *   npm run demo                 # rebuild all three, then start the site
 *   npm run demo -- pump-qepe    # one sample
 *   npm run demo -- --no-site    # rebuild and compare only
 *
 * For each sample it reads the stored trade record, detects the events again,
 * runs the stored script through the number check, lays the clip out from the
 * stored line timings, mixes the crowd under the stored voice, and compares
 * the result byte for byte with the clip and audio the repo ships. Nothing is
 * fetched: the only things not remade are the script's wording and the voice,
 * which need a model key and a speech key.
 */
import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { checkLine } from '../core/check';
import { buildClip } from '../core/clip';
import type { ClipData } from '../core/clip-types';
import { loadCrowdSounds, mixCrowd, readWav } from '../core/crowd';
import { detect } from '../core/detect';
import { factsForClip } from '../core/facts';
import type { Script } from '../core/script';
import type { TradeRecord } from '../core/types';
import { toWav, type TimedLine } from '../core/voice';
import { parseArgs } from './args';

const args = parseArgs(process.argv.slice(2));
const names = args._.length > 0 ? args._ : (await readdir('samples')).sort();
const sounds = await loadCrowdSounds();
let failed = false;

for (const name of names) {
  const record = JSON.parse(await readFile(`records/${name}.json`, 'utf8')) as TradeRecord;
  const script = JSON.parse(await readFile(`scripts/${name}.script.json`, 'utf8')) as Script;
  const timings = JSON.parse(await readFile(`audio/${name}.timings.json`, 'utf8')) as TimedLine[];
  const shipped = JSON.parse(await readFile(`samples/${name}/clip.json`, 'utf8')) as ClipData;

  const list = detect(record);
  const facts = new Map(factsForClip(list).map((f) => [f.id, f]));
  const bad = script.lines.filter((l) => {
    const f = facts.get(l.eventId);
    return !f || !checkLine(l.caption, f).ok;
  });

  const clip = buildClip(name, record, script, timings, `/api/clips/${name}/audio`);
  if (shipped.report) clip.report = shipped.report;
  if (shipped.crowd) clip.crowd = true;
  const voice = readWav(await readFile(`samples/${name}/voice.wav`));
  const audio = toWav(shipped.crowd ? mixCrowd(voice, clip, list, sounds) : voice);

  const sameClip = JSON.stringify(clip) === JSON.stringify(shipped);
  const sameAudio = audio.equals(await readFile(`samples/${name}/audio.wav`));
  const ok = bad.length === 0 && sameClip && sameAudio;
  failed ||= !ok;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}`);
  console.log(`     ${record.trades.length} trades -> ${list.events.length} events -> ${script.lines.length} lines, ${clip.durationSeconds}s`);
  console.log(`     number check: ${bad.length === 0 ? 'every line passes' : `${bad.length} line(s) fail`}`);
  console.log(`     clip data:    ${sameClip ? 'identical to the shipped clip.json' : 'DIFFERENT from the shipped clip.json'}`);
  console.log(`     audio:        ${sameAudio ? 'identical to the shipped audio.wav' : 'DIFFERENT from the shipped audio.wav'}`);
}

if (failed) {
  console.error('\nA sample did not rebuild to what the repo ships.');
  process.exit(1);
}
if (args['no-site']) process.exit(0);

const port = String(args.port ?? 3000);
console.log('\nStarting the site. Open:');
for (const name of names) console.log(`  http://localhost:${port}/clip/${name}`);
console.log('Press Ctrl+C to stop.\n');
const site = spawn('npx', ['next', 'dev', '-p', port], { stdio: 'inherit', shell: true });
site.on('exit', (code) => process.exit(code ?? 0));
