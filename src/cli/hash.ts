/**
 * Print the hashes a clip's match report carries.
 *
 *   npm run hash -- records/my-window.json
 */
import { readFile } from 'node:fs/promises';
import { hashOf } from '../core/canonical';
import { detect } from '../core/detect';
import type { TradeRecord } from '../core/types';

const file = process.argv[2];
if (!file) {
  console.error('Usage: npm run hash -- records/<name>.json');
  process.exit(1);
}
const record = JSON.parse(await readFile(file, 'utf8')) as TradeRecord;
const list = detect(record);
console.log(`record  ${hashOf(record)}`);
console.log(`events  ${hashOf(list)}`);
