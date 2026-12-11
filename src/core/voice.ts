/**
 * Text to speech through an OpenAI-compatible `/audio/speech` endpoint.
 * The answer has to be raw 16-bit PCM (content type audio/pcm); it is returned
 * as mono 16-bit PCM samples with their sample rate. A service that sends an
 * encoded file unless asked otherwise (OpenAI's own does) needs
 * ONCOMMS_TTS_FORMAT=pcm, which is sent as `response_format`.
 */
export interface VoiceOptions {
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  voice?: string;
  /** Sent as `response_format` when set. Leave unset for a service that returns raw PCM by default. */
  format?: string;
  fetchImpl?: typeof fetch;
  /** How long one request may take, in milliseconds. */
  timeoutMs?: number;
  /** How many times a line is asked for again after a 429, a 5xx or a network error. */
  retries?: number;
  /** First wait before a retry, in milliseconds. */
  backoffMs?: number;
}

export interface Pcm {
  sampleRate: number;
  /** Mono, 16-bit signed samples. */
  samples: Int16Array;
}

export interface TimedLine {
  eventId: string;
  /** Seconds from the start of the take. */
  start: number;
  end: number;
}

function config(opts: VoiceOptions) {
  const baseUrl = (opts.baseUrl ?? process.env.ONCOMMS_TTS_BASE_URL ?? 'https://api.orbio.so/api/v1').replace(/\/$/, '');
  const apiKey = opts.apiKey ?? process.env.ONCOMMS_TTS_API_KEY ?? '';
  const model = opts.model ?? process.env.ONCOMMS_TTS_MODEL ?? 'fish-audio/drama-3';
  const voice = opts.voice ?? process.env.ONCOMMS_TTS_VOICE;
  const format = opts.format ?? process.env.ONCOMMS_TTS_FORMAT;
  if (!apiKey) throw new Error('ONCOMMS_TTS_API_KEY is not set');
  return { baseUrl, apiKey, model, voice, format };
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Speak one piece of text. A request that stalls is cut off, and a failure
 * that is likely to pass (rate limit, server error, dropped connection) is
 * tried again a couple of times, so one bad moment at the speech service does
 * not throw away a finished script.
 */
export async function speak(text: string, opts: VoiceOptions = {}): Promise<Pcm> {
  const c = config(opts);
  const retries = opts.retries ?? 2;
  let type = '';
  let bytes: Buffer;
  for (let attempt = 0; ; attempt++) {
    // What went wrong on this try, and whether asking again could help.
    let failure: { error: Error; again: boolean };
    try {
      const res = await (opts.fetchImpl ?? fetch)(`${c.baseUrl}/audio/speech`, {
        method: 'POST',
        headers: { authorization: `Bearer ${c.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: c.model, input: text, ...(c.voice ? { voice: c.voice } : {}), ...(c.format ? { response_format: c.format } : {}) }),
        signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
      });
      if (res.ok) {
        type = res.headers.get('content-type') ?? '';
        bytes = Buffer.from(await res.arrayBuffer());
        break;
      }
      // A refused request (bad key, bad input) fails the same way every time.
      failure = {
        error: new Error(`Speech request failed (${res.status}): ${(await res.text()).slice(0, 300)}`),
        again: res.status === 429 || res.status >= 500,
      };
    } catch (err) {
      // The connection failed, stalled past the time limit, or the audio was cut short.
      failure = { error: new Error(`Speech request failed (network error): ${err instanceof Error ? err.message : String(err)}`), again: true };
    }
    if (!failure.again || attempt >= retries) throw failure.error;
    await sleep((opts.backoffMs ?? 1500) * 2 ** attempt);
  }
  if (!type.startsWith('audio/pcm')) throw new Error(`Unexpected audio type from the speech service: ${type}`);
  const rate = Number(/rate=(\d+)/.exec(type)?.[1] ?? 24000);
  const channels = Number(/channels=(\d+)/.exec(type)?.[1] ?? 1);
  const all = new Int16Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 2));
  if (channels === 1) return { sampleRate: rate, samples: Int16Array.from(all) };
  // Mix down to mono.
  const mono = new Int16Array(Math.floor(all.length / channels));
  for (let i = 0; i < mono.length; i++) {
    let sum = 0;
    for (let ch = 0; ch < channels; ch++) sum += all[i * channels + ch]!;
    mono[i] = Math.round(sum / channels);
  }
  return { sampleRate: rate, samples: mono };
}

/** Cut leading and trailing near-silence, leaving a short pad. */
export function trimSilence(pcm: Pcm, threshold = 350, padSeconds = 0.04): Pcm {
  const s = pcm.samples;
  let a = 0;
  let b = s.length - 1;
  while (a < s.length && Math.abs(s[a]!) < threshold) a++;
  while (b > a && Math.abs(s[b]!) < threshold) b--;
  const pad = Math.round(padSeconds * pcm.sampleRate);
  return { sampleRate: pcm.sampleRate, samples: s.slice(Math.max(0, a - pad), Math.min(s.length, b + pad + 1)) };
}

/**
 * Bring a line to a standard loudness. Each line is voiced separately, and
 * some takes come back much quieter than others.
 */
export function level(pcm: Pcm, targetRms = 3200, maxPeak = 30000): Pcm {
  const s = pcm.samples;
  let sumSquares = 0;
  let voiced = 0;
  let peak = 0;
  for (let i = 0; i < s.length; i++) {
    const v = Math.abs(s[i]!);
    if (v > peak) peak = v;
    // Measure the voice, not the pauses inside the line.
    if (v >= 200) {
      sumSquares += v * v;
      voiced++;
    }
  }
  if (voiced === 0 || peak === 0) return pcm;
  const rms = Math.sqrt(sumSquares / voiced);
  const gain = Math.min(targetRms / rms, maxPeak / peak, 8);
  const out = new Int16Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = Math.round(s[i]! * gain);
  return { sampleRate: pcm.sampleRate, samples: out };
}

/**
 * Join spoken lines into one take with a gap between them, and report where
 * each line starts and ends.
 */
export function joinLines(parts: { eventId: string; pcm: Pcm }[], gapSeconds = 0.3): { pcm: Pcm; timings: TimedLine[] } {
  if (parts.length === 0) return { pcm: { sampleRate: 24000, samples: new Int16Array(0) }, timings: [] };
  const rate = parts[0]!.pcm.sampleRate;
  if (parts.some((p) => p.pcm.sampleRate !== rate)) throw new Error('Lines have different sample rates');
  const gap = Math.round(gapSeconds * rate);
  const total = parts.reduce((n, p) => n + p.pcm.samples.length, 0) + gap * (parts.length - 1);
  const out = new Int16Array(total);
  const timings: TimedLine[] = [];
  let at = 0;
  for (const p of parts) {
    out.set(level(p.pcm).samples, at);
    timings.push({ eventId: p.eventId, start: at / rate, end: (at + p.pcm.samples.length) / rate });
    at += p.pcm.samples.length + gap;
  }
  return { pcm: { sampleRate: rate, samples: out }, timings };
}

/** Encode mono 16-bit PCM as a WAV file. */
export function toWav(pcm: Pcm): Buffer {
  const data = Buffer.from(pcm.samples.buffer, pcm.samples.byteOffset, pcm.samples.byteLength);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(pcm.sampleRate, 24);
  header.writeUInt32LE(pcm.sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}
