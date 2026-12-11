import { mkdir, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { SITE_URL } from '../app/site';
import type { ClipData } from '../core/clip-types';
import { siteHost } from '../video/layout';
import { within } from './deadline';
import { madeDir, moveInto, type VideoFormat } from './store';

const BUNDLE = path.join(process.cwd(), 'remotion-bundle');
const COMPOSITION: Record<VideoFormat, string> = { portrait: 'ClipPortrait', landscape: 'ClipLandscape' };
/** The longest one video file may take. Renders on the live server take one to two minutes. */
const RENDER_LIMIT_MS = 8 * 60_000;
/** The longest opening the composition may take before the render is given up. */
const SELECT_LIMIT_MS = 120_000;

/**
 * Whether this machine has the video bundle. It does not start the render
 * browser: whether a render really works is shown by the last render's result
 * on /api/health.
 */
export async function canRender(): Promise<boolean> {
  try {
    await stat(path.join(BUNDLE, 'index.html'));
    return true;
  } catch {
    return false;
  }
}

/**
 * Render a clip to MP4. The composition is the same one the web player shows.
 * The audio is fetched from this server, so the address must be reachable
 * from the render browser. The file is written under another name and put in
 * place only when it is complete, so the video being served is never half-written.
 */
export async function renderClip(clip: ClipData, format: VideoFormat): Promise<string> {
  // Loaded lazily: the renderer has no build for some development machines.
  const { makeCancelSignal, renderMedia, selectComposition } = await import('@remotion/renderer');
  const port = process.env.PORT ?? '3000';
  // The address printed in the video is the one this server is reached at, the same one the pages use.
  const inputProps = { clip: { ...clip, audio: `http://127.0.0.1:${port}${clip.audio}` }, site: siteHost(SITE_URL) };
  const outputLocation = path.join(madeDir(clip.id), `${format}.mp4`);
  const partial = path.join(madeDir(clip.id), `${format}.partial.mp4`);
  const { cancelSignal, cancel } = makeCancelSignal();
  let tookTooLong = false;
  const timer = setTimeout(() => {
    tookTooLong = true;
    cancel();
  }, RENDER_LIMIT_MS);
  try {
    await mkdir(madeDir(clip.id), { recursive: true });
    // A render that a restart cut off leaves its half-written file behind.
    await unlink(partial).catch(() => {});
    const composition = await within(selectComposition({ serveUrl: BUNDLE, id: COMPOSITION[format], inputProps, cancelSignal }), SELECT_LIMIT_MS, 'Opening the video composition').catch((err: unknown) => {
      // Stops a composition that is still opening, so its browser is closed instead of left running beside the next one.
      cancel();
      throw err;
    });
    await renderMedia({
      composition,
      serveUrl: BUNDLE,
      codec: 'h264',
      // A little more compression than the renderer's default, to keep the files small enough to post.
      crf: 23,
      outputLocation: partial,
      inputProps,
      // Keep memory use predictable on a small container.
      concurrency: Number(process.env.RENDER_CONCURRENCY) > 0 ? Number(process.env.RENDER_CONCURRENCY) : 2,
      timeoutInMilliseconds: 60000,
      cancelSignal,
    });
    await moveInto(partial, outputLocation);
  } catch (err) {
    await unlink(partial).catch(() => {});
    if (tookTooLong) throw new Error(`The ${format} render took too long (over ${RENDER_LIMIT_MS / 60_000} minutes)`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
  return outputLocation;
}
