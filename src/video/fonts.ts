import { loadFont as loadDisplay } from '@remotion/google-fonts/ArchivoBlack';
import { loadFont as loadBody } from '@remotion/google-fonts/Inter';

// Loaded from Google Fonts so the web player and the rendered video look the same.
// Only the latin subset: every file is fetched from fonts.gstatic.com in each render tab, and
// a fetch that fails stops the render, so no more files are asked for than the clip needs.
// Accented letters outside it are drawn in the fallback faces below.
const display = loadDisplay('normal', { weights: ['400'], subsets: ['latin'] });
const body = loadBody('normal', { weights: ['400', '600'], subsets: ['latin'] });

// Token symbols can be Chinese, Japanese, Korean or emoji, which neither face has.
// The Noto families are the ones installed on the render server; a browser falls
// through to its own system fonts.
const FALLBACK = '"Noto Sans", "Noto Sans CJK SC", "Noto Sans CJK JP", "Noto Sans CJK KR", "Noto Color Emoji", sans-serif';

export const DISPLAY_FONT = `"${display.fontFamily}", "Arial Black", Arial, ${FALLBACK}`;
export const BODY_FONT = `"${body.fontFamily}", "Helvetica Neue", Arial, ${FALLBACK}`;
