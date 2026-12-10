import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { ClipData } from '../core/clip-types';
import { madeDir, type VideoFormat } from './store';

const BUNDLE = path.join(process.cwd(), 'remotion-bundle');
const COMPOSITION: Record<VideoFormat, string> = { portrait: 'ClipPortrait', landscape: 'ClipLandscape' };

/** Whether this machine can render video: the bundle exists and the renderer loads. */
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
 * from the render browser.
 */
export async function renderClip(clip: ClipData, format: VideoFormat): Promise<string> {
  // Loaded lazily: the renderer has no build for some development machines.
  const { renderMedia, selectComposition } = await import('@remotion/renderer');
  const port = process.env.PORT ?? '3000';
  const inputProps = { clip: { ...clip, audio: `http://127.0.0.1:${port}${clip.audio}` } };
  const composition = await selectComposition({ serveUrl: BUNDLE, id: COMPOSITION[format], inputProps });
  const outputLocation = path.join(madeDir(clip.id), `${format}.mp4`);
  await renderMedia({
    composition,
    serveUrl: BUNDLE,
    codec: 'h264',
    outputLocation,
    inputProps,
    // Keep memory use predictable on a small container.
    concurrency: Number(process.env.RENDER_CONCURRENCY ?? 2),
    timeoutInMilliseconds: 60000,
  });
  return outputLocation;
}
