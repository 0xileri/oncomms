/**
 * Prepare this machine to render video: download the headless browser and
 * bundle the clip composition into remotion-bundle/.
 *
 *   npm run setup:video              both steps
 *   node scripts/setup-video.mjs browser   only the browser download
 *   node scripts/setup-video.mjs bundle    only the bundle
 *
 * The Docker build runs the two steps apart: the browser download needs only
 * node_modules and this file, so it stays cached when the source changes.
 * Rendering needs Linux, macOS or Windows x64.
 */
import path from 'node:path';

const step = process.argv[2] ?? 'all';
if (!['all', 'browser', 'bundle'].includes(step)) {
  console.error(`Unknown step "${step}". Use browser, bundle, or nothing for both.`);
  process.exit(1);
}

if (step !== 'bundle') {
  const { ensureBrowser } = await import('@remotion/renderer');
  await ensureBrowser();
  console.log('Headless browser ready');
}

if (step !== 'browser') {
  const { bundle } = await import('@remotion/bundler');
  const out = await bundle({
    entryPoint: path.resolve('src/video/index.ts'),
    outDir: path.resolve('remotion-bundle'),
  });
  console.log(`Video bundle ready at ${out}`);
}
