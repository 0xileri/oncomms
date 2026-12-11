/**
 * The crowd bed: a stadium crowd under the commentary whose level follows the
 * trading. It is louder when buyers are on top, roars on the biggest buy,
 * groans on the biggest sell or a liquidity pull, and falls away in a quiet
 * spell. The three sounds it is built from were generated for On Comms and
 * are stored in assets/crowd/.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { windowTimeAt, type ClipData } from './clip-types';
import type { EventList } from './types';
import type { Pcm } from './voice';

export interface CrowdSounds {
  ambience: Pcm;
  roar: Pcm;
  groan: Pcm;
}

/** Read a mono 16-bit WAV file. */
export function readWav(file: Buffer): Pcm {
  if (file.toString('ascii', 0, 4) !== 'RIFF' || file.toString('ascii', 8, 12) !== 'WAVE') throw new Error('Not a WAV file');
  let at = 12;
  let sampleRate = 0;
  let channels = 1;
  while (at + 8 <= file.length) {
    const id = file.toString('ascii', at, at + 4);
    const size = file.readUInt32LE(at + 4);
    if (id === 'fmt ') {
      channels = file.readUInt16LE(at + 10);
      sampleRate = file.readUInt32LE(at + 12);
      if (file.readUInt16LE(at + 22) !== 16) throw new Error('Only 16-bit WAV is supported');
    } else if (id === 'data') {
      const frames = Math.floor(Math.min(size, file.length - at - 8) / 2 / channels);
      const samples = new Int16Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let ch = 0; ch < channels; ch++) sum += file.readInt16LE(at + 8 + (i * channels + ch) * 2);
        samples[i] = Math.round(sum / channels);
      }
      return { sampleRate, samples };
    }
    at += 8 + size + (size % 2);
  }
  throw new Error('WAV file has no audio data');
}

export async function loadCrowdSounds(dir = path.join(process.cwd(), 'assets', 'crowd')): Promise<CrowdSounds> {
  const load = async (name: string): Promise<Pcm> => readWav(await readFile(path.join(dir, `${name}.wav`)));
  return { ambience: await load('ambience'), roar: await load('roar'), groan: await load('groan') };
}

/** Change the sample rate, and scale so the sound's loudness (RMS) is `rms`. */
function prepare(pcm: Pcm, rate: number, rms: number): Float32Array {
  const ratio = pcm.sampleRate / rate;
  const out = new Float32Array(Math.floor(pcm.samples.length / ratio));
  let sumSquares = 0;
  for (let i = 0; i < out.length; i++) {
    const x = i * ratio;
    const a = Math.floor(x);
    const s0 = pcm.samples[a] ?? 0;
    const s1 = pcm.samples[a + 1] ?? s0;
    out[i] = s0 + (s1 - s0) * (x - a);
    sumSquares += out[i]! * out[i]!;
  }
  const gain = rms / Math.max(1, Math.sqrt(sumSquares / Math.max(1, out.length)));
  for (let i = 0; i < out.length; i++) out[i]! *= gain;
  return out;
}

const UP = new Set(['big_buy', 'new_high', 'comeback', 'buy_run', 'liquidity_add', 'lp_burn']);

export interface CrowdCue {
  /** Seconds into the audio. */
  at: number;
  sound: 'roar' | 'groan';
  why: string;
}

/**
 * Where the crowd reacts: a roar on the biggest buy, a groan on the biggest
 * sell and on a liquidity removal, and the matching reaction on the clip's
 * loudest line when it is not one of those.
 */
export function crowdCues(clip: ClipData, list: EventList): CrowdCue[] {
  const events = new Map(list.events.map((e) => [e.id, e]));
  const usd = (id: string): number => Number((events.get(id)?.data as { usd?: number } | undefined)?.usd ?? 0);
  const cues: CrowdCue[] = [];
  const biggest = (type: string) => clip.lines.filter((l) => l.type === type).sort((a, b) => usd(b.eventId) - usd(a.eventId))[0];
  const buy = biggest('big_buy');
  const sell = biggest('big_sell');
  if (buy) cues.push({ at: buy.start + 0.4, sound: 'roar', why: 'biggest buy' });
  if (sell) cues.push({ at: sell.start + 0.4, sound: 'groan', why: 'biggest sell' });
  for (const l of clip.lines) if (l.type === 'liquidity_remove') cues.push({ at: l.start + 0.4, sound: 'groan', why: 'liquidity removed' });
  const caps = (x: string): number => x.replace(/[^A-Z]/g, '').length;
  const loudest = [...clip.lines].sort((a, b) => caps(b.caption) - caps(a.caption))[0];
  if (loudest && caps(loudest.caption) > 8 && !cues.some((c) => Math.abs(c.at - (loudest.start + 0.4)) < 0.01)) {
    cues.push({ at: loudest.start + 0.4, sound: UP.has(loudest.type) ? 'roar' : 'groan', why: 'the shouted line' });
  }
  return cues.sort((a, b) => a.at - b.at);
}

/**
 * The chart timing the first clips were mixed with: the chart reaches each
 * event as its line begins and moves evenly between. Kept as it was; see
 * crowdLevel.
 */
function firstChartTimeAt(clip: ClipData, audioSeconds: number): number {
  const anchors: [number, number][] = [[0, clip.window.from]];
  for (const l of clip.lines) {
    const prev = anchors[anchors.length - 1]!;
    anchors.push([Math.max(prev[0] + 0.001, l.start), Math.max(prev[1], l.ts)]);
  }
  const lastTs = anchors[anchors.length - 1]![1];
  anchors.push([Math.max(anchors[anchors.length - 1]![0] + 0.001, clip.durationSeconds - 1), Math.max(lastTs, clip.window.to)]);
  if (audioSeconds <= 0) return clip.window.from;
  for (let i = 1; i < anchors.length; i++) {
    const [a0, w0] = anchors[i - 1]!;
    const [a1, w1] = anchors[i]!;
    if (audioSeconds <= a1) return w0 + ((audioSeconds - a0) / (a1 - a0)) * (w1 - w0);
  }
  return clip.window.to;
}

/**
 * How loud the crowd is at each moment, 0 to 1: it follows the share of
 * traded value that was buying over the last few bars the chart has shown,
 * and drops to almost nothing during a quiet spell.
 */
export function crowdLevel(clip: ClipData, audioSeconds: number): number {
  const quiet = clip.lines.find((l) => l.type === 'quiet' && audioSeconds >= l.start && audioSeconds <= l.end + 0.5);
  if (quiet) return 0.08;
  // A new clip's crowd follows the chart as the video shows it. The audio of
  // clips made earlier was mixed with the chart timing of that day, and is
  // mixed the same way again so it comes out sample for sample.
  const now = clip.detector ? windowTimeAt(clip, audioSeconds) : firstChartTimeAt(clip, audioSeconds);
  const index = Math.min(clip.bars.length - 1, Math.max(0, Math.floor((now - clip.window.from) / clip.barSeconds)));
  let buy = 0;
  let sell = 0;
  for (let i = Math.max(0, index - 4); i <= index; i++) {
    buy += clip.bars[i]?.buyUsd ?? 0;
    sell += clip.bars[i]?.sellUsd ?? 0;
  }
  const share = buy + sell > 0 ? buy / (buy + sell) : 0.5;
  return 0.35 + 0.65 * share;
}

/** Loudness targets, on the 16-bit scale. The voice sits at about 3,200. */
const AMBIENCE_RMS = 520;
const ROAR_RMS = 1100;
const GROAN_RMS = 950;

/** Mix the crowd under a voiced clip. The result runs to the end of the clip. */
export function mixCrowd(voice: Pcm, clip: ClipData, list: EventList, sounds: CrowdSounds): Pcm {
  const rate = voice.sampleRate;
  const total = Math.max(voice.samples.length, Math.ceil(clip.durationSeconds * rate));
  const mix = new Float32Array(total);
  for (let i = 0; i < voice.samples.length; i++) mix[i] = voice.samples[i]!;

  // Ambience, looped with a crossfade so the join cannot be heard.
  const bed = prepare(sounds.ambience, rate, AMBIENCE_RMS);
  const fade = Math.min(Math.floor(rate * 0.75), Math.floor(bed.length / 4));
  const period = bed.length - fade;
  const step = Math.floor(rate * 0.05);
  let level = crowdLevel(clip, 0);
  let target = level;
  const smoothing = 1 - Math.exp(-1 / (rate * 0.5));
  const fadeIn = rate * 0.6;
  const fadeOut = rate * 1.2;
  for (let i = 0; i < total; i++) {
    if (i % step === 0) target = crowdLevel(clip, i / rate);
    level += (target - level) * smoothing;
    const p = i % period;
    let s = bed[p]!;
    if (p < fade && i >= period) {
      const w = p / fade;
      s = s * w + bed[period + p]! * (1 - w);
    }
    const edge = Math.min(1, i / fadeIn, (total - i) / fadeOut);
    mix[i]! += s * level * edge;
  }

  // Reactions.
  const reaction = { roar: prepare(sounds.roar, rate, ROAR_RMS), groan: prepare(sounds.groan, rate, GROAN_RMS) };
  for (const cue of crowdCues(clip, list)) {
    const sound = reaction[cue.sound];
    const start = Math.round(cue.at * rate);
    const attack = rate * 0.15;
    const release = rate * 1.0;
    for (let i = 0; i < sound.length && start + i < total; i++) {
      const edge = Math.min(1, i / attack, (sound.length - i) / release);
      mix[start + i]! += sound[i]! * edge;
    }
  }

  // Keep peaks inside 16 bits without hard clipping.
  const out = new Int16Array(total);
  const knee = 26000;
  for (let i = 0; i < total; i++) {
    const v = mix[i]!;
    const a = Math.abs(v);
    const limited = a <= knee ? a : knee + (32767 - knee) * Math.tanh((a - knee) / (32767 - knee));
    out[i] = Math.round(Math.sign(v) * limited);
  }
  return { sampleRate: rate, samples: out };
}
