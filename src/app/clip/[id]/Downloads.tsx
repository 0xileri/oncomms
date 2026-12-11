'use client';

import { useEffect, useState } from 'react';

type VideoState = 'pending' | 'ready' | 'failed';
interface Status {
  video: { portrait: VideoState; landscape: VideoState };
}

const FORMATS: ['portrait' | 'landscape', string][] = [
  ['portrait', 'Vertical 9:16'],
  ['landscape', 'Wide 16:9'],
];

/** MP4 download buttons. Waits for the render if it is still running. */
export function Downloads({ id }: { id: string }) {
  const [status, setStatus] = useState<Status | null>(null);

  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const res = await fetch(`/api/clips/${id}/status`, { cache: 'no-store' });
        if (!live) return;
        if (res.ok) {
          const next = (await res.json()) as Status;
          setStatus(next);
          if (next.video.portrait !== 'pending' && next.video.landscape !== 'pending') return;
        }
      } catch {
        // Try again below.
      }
      if (live) timer = setTimeout(tick, 3000);
    };
    void tick();
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [id]);

  if (!status) return null;
  const { video } = status;
  if (video.portrait === 'failed' && video.landscape === 'failed') {
    return <p className="sub actions-note">Video files are not available for this clip. It plays in full above.</p>;
  }
  return (
    <>
      {FORMATS.map(([format, label]) =>
        video[format] === 'ready' ? (
          <a key={format} className="btn" href={`/api/clips/${id}/video?format=${format}&download=1`}>
            Download MP4 · {label}
          </a>
        ) : video[format] === 'pending' ? (
          <span key={format} className="btn btn-wait" role="status">
            Rendering MP4 · {label}…
          </span>
        ) : null,
      )}
      {video.portrait === 'pending' || video.landscape === 'pending' ? (
        <p className="sub actions-note">Each video file takes about a minute to make. The buttons turn into downloads when they are ready.</p>
      ) : null}
    </>
  );
}
