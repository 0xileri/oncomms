import { loadFont as loadDisplay } from '@remotion/google-fonts/ArchivoBlack';
import { loadFont as loadBody } from '@remotion/google-fonts/Inter';

// Loaded from Google Fonts so the web player and the rendered video look the same.
const display = loadDisplay('normal', { weights: ['400'], subsets: ['latin'] });
const body = loadBody('normal', { weights: ['400', '600'], subsets: ['latin'] });

export const DISPLAY_FONT = `"${display.fontFamily}", "Arial Black", Arial, sans-serif`;
export const BODY_FONT = `"${body.fontFamily}", "Helvetica Neue", Arial, sans-serif`;
