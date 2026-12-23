// Prints what osmium must keep, one filter per line. KINDS is the path to Disha's js/kinds.js.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { osmiumFilters } from './lib.mjs';
const { CATEGORIES } = await import(pathToFileURL(path.resolve(process.env.KINDS)).href);
console.log(osmiumFilters(CATEGORIES).join('\n'));
