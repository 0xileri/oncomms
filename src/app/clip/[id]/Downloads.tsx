'use client';

import { useEffect, useState } from 'react';

type VideoState = 'pending' | 'ready' | 'failed';
interface Status {
  video: { portrait: VideoState; landscape: VideoState };
  /** When the status last changed, epoch seconds. */
  updatedAt?: number;
}

const FORMATS: ['portrait' | 'landscape', string][] = [
  ['portrait', 'Vertical 9:16'],
  ['landscape', 'Wide 16:9'],
];

/** How many status requests in a row may fail before the buttons give up. */
const MAX_MISSES = 5;

/** MP4 download buttons. Waits for the render if it is still running. */
export function Downloads({ id }: { id: string }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [lost, setLost] = useState(false);

  useEffect(() => {
    let live = true;
    let misses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const res = await fetch(`/api/clips/${id}/status`, { cache: 'no-store' });
        if (!live) return;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const next = (await res.json()) as Status;
        if (!live) return;
        misses = 0;
        setStatus(next);
        if (next.video.portrait !== 'pending' && next.video.landscape !== 'pending') return;
      } catch {
        if (!live) return;
        misses++;
        if (misses >= MAX_MISSES) {
          setLost(true);
          return;
        }
      }
      timer = setTimeout(tick, 3000);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  if (!status) {
    if (lost) return <p className="sub actions-note">The video files could not be checked. Reload the page to try again. The clip plays in full above.</p>;
    // Holds the row's place so the page does not jump when the answer arrives.
    return (
      <span className="btn btn-wait" role="status">
        Checking the video files…
      </span>
    );
  }
  const { video } = status;
  if (video.portrait === 'failed' && video.landscape === 'failed') {
    return <p className="sub actions-note">Video files are not available for this clip. It plays in full above.</p>;
  }
  // A file rendered again gets a new address, so an earlier download is not served from a cache.
  const version = status.updatedAt ? `&v=${status.updatedAt}` : '';
  const missing = FORMATS.filter(([format]) => video[format] === 'failed').map(([, label]) => label);
  const pending = video.portrait === 'pending' || video.landscape === 'pending';
  return (
    <>
      {FORMATS.map(([format, label]) =>
        video[format] === 'ready' ? (
          <a key={format} className="btn" href={`/api/clips/${id}/video?format=${format}&download=1${version}`}>
            Download MP4 · {label}
          </a>
        ) : video[format] === 'pending' ? (
          <span key={format} className="btn btn-wait" role="status">
            Rendering MP4 · {label}…
          </span>
        ) : null,
      )}
      {pending && !lost ? (
        <p className="sub actions-note">Each video file takes about a minute to make. The buttons turn into downloads when they are ready.</p>
      ) : null}
      {pending && lost ? <p className="sub actions-note">The server stopped answering. Reload the page to see whether the video files are ready.</p> : null}
      {missing.length > 0 ? <p className="sub actions-note">The {missing.join(' and ')} video file could not be made for this clip.</p> : null}
    </>
  );
}
