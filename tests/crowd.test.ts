import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ClipData } from '../src/core/clip-types';
import { crowdCues, crowdLevel, mixCrowd, readWav, type CrowdSounds } from '../src/core/crowd';
import { detect } from '../src/core/detect';
import type { TradeRecord } from '../src/core/types';
import { toWav, type Pcm } from '../src/core/voice';

const samples = readdirSync('samples');
const load = (name: string) => ({
  clip: JSON.parse(readFileSync(`samples/${name}/clip.json`, 'utf8')) as ClipData,
  list: detect(JSON.parse(readFileSync(`records/${name}.json`, 'utf8')) as TradeRecord),
});

function tone(seconds: number, amplitude: number, rate = 8000): Pcm {
  const samples = new Int16Array(Math.round(seconds * rate));
  for (let i = 0; i < samples.length; i++) samples[i] = Math.round(amplitude * Math.sin(i / 3));
  return { sampleRate: rate, samples };
}

describe('crowd bed', () => {
  it('reads back a WAV it wrote', () => {
    const pcm = tone(0.5, 1000);
    const back = readWav(toWav(pcm));
    expect(back.sampleRate).toBe(pcm.sampleRate);
    expect(Array.from(back.samples)).toEqual(Array.from(pcm.samples));
  });

  it.each(samples)('%s: reacts to the biggest buy and the biggest sell, inside the clip', (name) => {
    const { clip, list } = load(name);
    const cues = crowdCues(clip, list);
    if (clip.lines.some((l) => l.type === 'big_buy')) expect(cues.some((c) => c.sound === 'roar' && c.why === 'biggest buy')).toBe(true);
    if (clip.lines.some((l) => l.type === 'big_sell')) expect(cues.some((c) => c.sound === 'groan' && c.why === 'biggest sell')).toBe(true);
    for (const c of cues) expect(c.at).toBeLessThan(clip.durationSeconds);
  });

  it.each(samples)('%s: the level stays between 0 and 1 and moves with the trading', (name) => {
    const { clip } = load(name);
    const levels = [];
    for (let t = 0; t < clip.durationSeconds; t += 0.5) levels.push(crowdLevel(clip, t));
    expect(Math.min(...levels)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...levels)).toBeLessThanOrEqual(1);
    expect(Math.max(...levels) - Math.min(...levels)).toBeGreaterThan(0.05);
  });

  it('keeps the voice on top and is the same every time', () => {
    const { clip, list } = load(samples[0]!);
    const voice = tone(clip.durationSeconds - 1.5, 4500);
    const sounds: CrowdSounds = { ambience: tone(4, 2000), roar: tone(2, 6000), groan: tone(2, 5000) };
    const a = mixCrowd(voice, clip, list, sounds);
    const b = mixCrowd(voice, clip, list, sounds);
    expect(Buffer.from(a.samples.buffer).equals(Buffer.from(b.samples.buffer))).toBe(true);
    expect(a.samples.length).toBe(Math.ceil(clip.durationSeconds * voice.sampleRate));
    // Loudness of what was added, against the voice.
    let added = 0;
    let spoken = 0;
    for (let i = 0; i < voice.samples.length; i++) {
      added += (a.samples[i]! - voice.samples[i]!) ** 2;
      spoken += voice.samples[i]! ** 2;
    }
    expect(Math.sqrt(added / spoken)).toBeLessThan(0.35);
  });
});
