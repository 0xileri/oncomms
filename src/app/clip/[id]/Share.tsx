'use client';

import { useState } from 'react';
import type { ClipData } from '../../../core/clip-types';
import { loudestLine, shownName } from '../../site';

/** The post text for a clip: its token and its biggest line. */
export function postText(clip: ClipData): string {
  const loudest = loudestLine(clip.lines);
  const line = loudest ? `"${loudest.caption}"` : '';
  return `$${shownName(clip.token.symbol)} on comms. ${line}\n\nEvery line is a real onchain trade you can click.`.trim();
}

/** Share a clip: a post with the text filled in, or the link on its own. */
export function Share({ clip, origin }: { clip: ClipData; origin: string }) {
  const [copied, setCopied] = useState<'no' | 'yes' | 'failed'>('no');
  const url = `${origin}/clip/${clip.id}`;
  const post = `https://x.com/intent/post?text=${encodeURIComponent(postText(clip))}&url=${encodeURIComponent(url)}`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied('yes');
      setTimeout(() => setCopied('no'), 2000);
    } catch {
      // The browser blocked the clipboard: show the link so it can be copied by hand.
      setCopied('failed');
    }
  };
  return (
    <>
      <a className="btn" href={post} target="_blank" rel="noreferrer">
        Share on X
      </a>
      <button type="button" className="btn" onClick={copy}>
        <span aria-live="polite">{copied === 'yes' ? 'Link copied' : 'Copy link'}</span>
      </button>
      {copied === 'failed' ? (
        <p className="sub actions-note" role="alert">
          The browser did not allow copying. Copy the link by hand: <span className="mono">{url}</span>
        </p>
      ) : null}
    </>
  );
}
