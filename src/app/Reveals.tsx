'use client';

import { useEffect } from 'react';

/**
 * Brings each `[data-reveal]` element in as it scrolls into view. The page is
 * readable without it: elements are hidden only once the `motion` class is
 * on the page, and that class is set only when motion is welcome.
 */
export function Reveals() {
  useEffect(() => {
    const root = document.documentElement;
    if (!root.classList.contains('motion')) return;
    const all = () => document.querySelectorAll<HTMLElement>('[data-reveal]:not(.is-in)');
    if (typeof IntersectionObserver === 'undefined') {
      all().forEach((el) => el.classList.add('is-in'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add('is-in');
          io.unobserve(e.target);
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );
    all().forEach((el) => io.observe(el));
    // Whatever has not come in after a while (a print, a very tall screen) is shown anyway.
    const late = window.setTimeout(() => all().forEach((el) => el.classList.add('is-in')), 6000);
    return () => {
      io.disconnect();
      window.clearTimeout(late);
    };
  }, []);
  return null;
}
