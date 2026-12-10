// Writes a content hash of the cached app files into sw.js as its VERSION. Run it before every
// commit that changes the app (tests/pwa.test.js fails if it is stale). A new VERSION is what
// tells phones that a new copy of the app is available.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function appHash(swSource = fs.readFileSync(path.join(root, 'sw.js'), 'utf8')) {
  const m = swSource.match(/const APP_FILES = (\[[\s\S]*?\]);/);
  const files = vm.runInNewContext(m[1]).filter((f) => f !== './');
  const h = crypto.createHash('sha256');
  for (const f of files) { h.update(f); h.update(fs.readFileSync(path.join(root, f))); }
  return h.digest('hex').slice(0, 10);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = path.join(root, 'sw.js');
  const src = fs.readFileSync(file, 'utf8');
  const next = src.replace(/const VERSION = '[^']*';/, `const VERSION = 'h${appHash(src)}';`);
  if (next !== src) fs.writeFileSync(file, next);
  console.log('sw.js VERSION =', next.match(/const VERSION = '([^']*)'/)[1]);
}
