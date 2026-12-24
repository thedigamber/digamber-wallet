import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'wallet', 'dist');
const base = (process.argv[2] || 'https://wallet.digamber.in').replace(/\/+$/, '');

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function listFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  }
  return out;
}

function urlFor(path) {
  if (path === 'index.html') return `${base}/`;
  return `${base}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

async function fetchBytes(url) {
  const res = await fetch(url, { cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(20000) });
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, body };
}

function referencedFiles(html) {
  const found = new Set();
  for (const [tag, name] of html.matchAll(/<([a-z][a-z0-9-]*)\b[^>]*>/gi)) {
    const kind = name.toLowerCase();
    if (kind === 'a' || (kind === 'link' && /\brel="canonical"/i.test(tag))) continue;
    for (const [, value] of tag.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
      if (/^(?:[a-z]+:)?\/\//i.test(value) && !value.startsWith(base)) {
        found.add(value);
        continue;
      }
      const path = value.replace(base, '').replace(/^\//, '').split(/[?#]/)[0];
      if (path) found.add(path);
    }
  }
  return found;
}

function showHtmlDifference(local, live) {
  const a = local.split('\n');
  const b = live.split('\n');
  const max = Math.max(a.length, b.length);
  let shown = 0;
  for (let i = 0; i < max && shown < 12; i += 1) {
    if (a[i] === b[i]) continue;
    console.log(`  line ${i + 1}`);
    console.log(`    built: ${(a[i] ?? '(none)').slice(0, 160)}`);
    console.log(`    live:  ${(b[i] ?? '(none)').slice(0, 160)}`);
    shown += 1;
  }
}

async function main() {
  if (!existsSync(join(dist, 'index.html'))) {
    console.log('wallet/dist is missing. Run "npm ci" and "npm run build" first.');
    process.exit(1);
  }
  const files = listFiles(dist).map((full) => relative(dist, full).split(sep).join('/'));
  console.log(`Comparing ${files.length} built files with ${base}\n`);
  let bad = 0;
  let localHtml = '';
  let liveHtml = '';
  const lines = new Array(files.length);
  let next = 0;
  let shown = 0;
  const check = async (i) => {
    const path = files[i];
    const local = readFileSync(join(dist, path));
    let live;
    try {
      live = await fetchBytes(urlFor(path)).catch(() => fetchBytes(urlFor(path)));
    } catch (err) {
      bad += 1;
      return `ERROR      ${path}  (${err.message})`;
    }
    if (path === 'index.html') {
      localHtml = local.toString('utf8');
      liveHtml = live.body.toString('utf8');
    }
    if (live.status !== 200) {
      bad += 1;
      return `MISSING    ${path}  (HTTP ${live.status})`;
    }
    if (sha256(local) !== sha256(live.body)) {
      bad += 1;
      return `DIFFERENT  ${path}\n  built ${sha256(local)}\n  live  ${sha256(live.body)}`;
    }
    return `MATCH      ${path}  ${sha256(local)}`;
  };
  const worker = async () => {
    while (next < files.length) {
      const i = next;
      next += 1;
      lines[i] = await check(i);
      while (shown < files.length && lines[shown] !== undefined) {
        console.log(lines[shown]);
        shown += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  if (liveHtml) {
    const known = new Set(files);
    const extra = [...referencedFiles(liveHtml)].filter((p) => !known.has(p));
    for (const p of extra) {
      console.log(`EXTRA      the live page loads ${p}, which this build does not have`);
      bad += 1;
    }
    if (localHtml !== liveHtml) {
      console.log('\nThe live index.html is not the same as the built one:');
      showHtmlDifference(localHtml, liveHtml);
    }
  }
  console.log('');
  if (bad === 0) {
    console.log(`All ${files.length} files served by ${base} are byte-for-byte the same as this build.`);
    process.exit(0);
  }
  console.log(`${bad} problem(s) found. The live wallet does not match this source code.`);
  process.exit(1);
}

main();
