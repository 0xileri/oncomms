/**
 * Prepare this machine to render video: download the headless browser and
 * bundle the clip composition into remotion-bundle/.
 *
 *   npm run setup:video
 *
 * Runs in the Docker build. Rendering needs Linux, macOS or Windows x64.
 */
import path from 'node:path';
import { bundle } from '@remotion/bundler';
import { ensureBrowser } from '@remotion/renderer';

await ensureBrowser();
const out = await bundle({
  entryPoint: path.resolve('src/video/index.ts'),
  outDir: path.resolve('remotion-bundle'),
});
console.log(`Video bundle ready at ${out}`);
