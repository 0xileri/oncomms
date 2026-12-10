'use client';

import { useState } from 'react';
import type { ClipData } from '../../../core/clip-types';

/** The post text for a clip: its token and its biggest line. */
export function postText(clip: ClipData): string {
  const caps = (x: string): number => x.replace(/[^A-Z]/g, '').length;
  const loudest = [...clip.lines].sort((a, b) => caps(b.caption) - caps(a.caption))[0];
  const line = loudest ? `"${loudest.caption}"` : '';
  return `$${clip.token.symbol} on comms. ${line}\n\nEvery line is a real onchain trade you can click.`.trim();
}

/** Share a clip: a post with the text filled in, or the link on its own. */
export function Share({ clip, origin }: { clip: ClipData; origin: string }) {
  const [copied, setCopied] = useState(false);
  const url = `${origin}/clip/${clip.id}`;
  const post = `https://x.com/intent/post?text=${encodeURIComponent(postText(clip))}&url=${encodeURIComponent(url)}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard is blocked: the link is still in the address bar.
    }
  };
  return (
    <div className="downloads share">
      <a className="download" href={post} target="_blank" rel="noreferrer">
        Share on X
      </a>
      <button type="button" className="download as-button" onClick={copy}>
        {copied ? 'Link copied' : 'Copy link'}
      </button>
    </div>
  );
}
