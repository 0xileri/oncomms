import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hashOf } from '../src/core/canonical';
import { buildClip, linesHash } from '../src/core/clip';
import type { ClipData } from '../src/core/clip-types';
import { loadCrowdSounds, mixCrowd, readWav } from '../src/core/crowd';
import { detect } from '../src/core/detect';
import type { Script } from '../src/core/script';
import type { TradeRecord } from '../src/core/types';
import { toWav, type TimedLine } from '../src/core/voice';

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

describe('clips already made', () => {
  it.each(readdirSync('samples'))('%s rebuilds to the clip that was shipped, field for field', (name) => {
    const shipped = read<ClipData>(`samples/${name}/clip.json`);
    const clip = buildClip(name, read<TradeRecord>(`records/${name}.json`), read<Script>(`scripts/${name}.script.json`), read<TimedLine[]>(`audio/${name}.timings.json`), `/api/clips/${name}/audio`);
    if (shipped.report) clip.report = shipped.report;
    if (shipped.crowd) clip.crowd = true;
    expect(JSON.stringify(clip)).toBe(JSON.stringify(shipped));
  });
});

describe('audio already made', () => {
  it.each(readdirSync('samples'))('%s: the crowd mixes under the stored voice to the audio that was shipped, byte for byte', async (name) => {
    const shipped = read<ClipData>(`samples/${name}/clip.json`);
    const voice = readWav(readFileSync(`samples/${name}/voice.wav`));
    const mixed = mixCrowd(voice, shipped, detect(read<TradeRecord>(`records/${name}.json`)), await loadCrowdSounds());
    expect(toWav(mixed).equals(readFileSync(`samples/${name}/audio.wav`))).toBe(true);
  });
});

describe('a new clip', () => {
  // A sample's trades, read as a record made today.
  const record: TradeRecord = { ...read<TradeRecord>('records/pull-demoncoin.json'), detector: 2 };
  const list = detect(record);
  const script: Script = {
    model: 'test',
    attempts: 1,
    dropped: [],
    lines: list.events
      .filter((e) => list.selected.includes(e.id))
      .map((e) => ({ eventId: e.id, ts: e.ts, sigs: e.sigs, caption: `Line for ${e.id}.`, spoken: `Line for ${e.id}.` })),
  };
  const timings: TimedLine[] = script.lines.map((l, i) => ({ eventId: l.eventId, start: i * 2, end: i * 2 + 1.5 }));
  const clip = buildClip('new', record, script, timings, '/api/clips/new/audio');

  it('says which detector made it and carries the hash of its event list', () => {
    expect(clip.detector).toBe(2);
    expect(clip.hashes.events).toBe(hashOf(list));
    expect(clip.hashes.record).toBe(hashOf(record));
  });

  it('carries a hash of its captions that changes when a caption changes', () => {
    expect(clip.hashes.lines).toBe(linesHash(clip.lines));
    const altered = clip.lines.map((l, i) => (i === 0 ? { ...l, caption: 'A $1,000,000 buy.' } : l));
    expect(linesHash(altered)).not.toBe(clip.hashes.lines);
    // Timing and chart position are not part of what the clip says.
    expect(linesHash(clip.lines.map((l) => ({ ...l, start: l.start + 1 })))).toBe(clip.hashes.lines);
  });

  it('opens on the kick-off and closes on full time', () => {
    expect(clip.lines[0]!.type).toBe('kickoff');
    expect(clip.lines[clip.lines.length - 1]!.type).toBe('full_time');
  });
});
