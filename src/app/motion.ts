'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

/** Whether the visitor's system asks for less motion. False until the page knows. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(q.matches);
    update();
    q.addEventListener('change', update);
    return () => q.removeEventListener('change', update);
  }, []);
  return reduced;
}

/** Whether an element is on screen, and the tab is in front. Animations stop when it is not. */
export function useOnScreen<T extends Element>(margin = '120px'): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  const [front, setFront] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver(([e]) => setSeen(Boolean(e?.isIntersecting)), { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [margin]);
  useEffect(() => {
    const update = () => setFront(document.visibilityState !== 'hidden');
    update();
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  return [ref, seen && front];
}

/** A clock in seconds that runs only while `running` is true, and keeps its place when paused. */
export function useClock(running: boolean): number {
  const [t, setT] = useState(0);
  const at = useRef(0);
  useEffect(() => {
    if (!running) return;
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      // A long gap (a tab put in the background) does not jump the clock.
      at.current += Math.min(0.1, (now - last) / 1000);
      last = now;
      setT(at.current);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running]);
  return t;
}

export const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** Ease out: fast at first, settling at the end. */
export const easeOut = (n: number): number => 1 - Math.pow(1 - clamp01(n), 3);

/** The parts of a caption, with each number marked so it can be shown on lemon. */
export function captionParts(caption: string): { text: string; num: boolean }[] {
  const out: { text: string; num: boolean }[] = [];
  // A clock time first, so "23:31" is one mark and not two numbers.
  const re = /\b\d{1,2}:\d{2}(?::\d{2})?\b|\$?\d[\d,]*(?:\.\d+)?%?/g;
  let at = 0;
  for (const m of caption.matchAll(re)) {
    if (m.index! > at) out.push({ text: caption.slice(at, m.index), num: false });
    out.push({ text: m[0], num: true });
    at = m.index! + m[0].length;
  }
  if (at < caption.length) out.push({ text: caption.slice(at), num: false });
  return out;
}
