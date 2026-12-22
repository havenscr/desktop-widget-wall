// Checks that every file that carries the version agrees, and that CHANGELOG.md has a section for
// it. Prints the version. Used by .github/workflows/release.yml and wall/src/version.test.ts.
//
//   node scripts/release-check.mjs [--tag v1.2.3] [--notes FILE] [--root DIR]
//
// --tag also requires that exact tag for the version; --notes writes the changelog section there.
// Exit 0: all agree. Exit 1: a difference, one line each on stderr. Exit 2: a wrong option.

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const opts = { root: join(dirname(fileURLToPath(import.meta.url)), '..'), tag: null, notes: null };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i].replace(/^--/, '');
  if (!argv[i].startsWith('--') || !Object.hasOwn(opts, key) || argv[i + 1] === undefined) {
    console.error('Usage: release-check.mjs [--tag v1.2.3] [--notes FILE] [--root DIR]');
    process.exit(2);
  }
  opts[key] = argv[i + 1];
}

const read = (file) => readFileSync(join(opts.root, file), 'utf8').replace(/\r\n/g, '\n');
const json = (file) => JSON.parse(read(file));
const cargo = 'src-tauri/Cargo.toml';
const lock = 'src-tauri/Cargo.lock';
// Each place as [name, reader]. The lock files are here because `npm ci` and cargo rewrite or refuse a stale one.
const places = [
  ['src-tauri/tauri.conf.json', () => json('src-tauri/tauri.conf.json').version],
  // The first version line of [package], before the next table.
  [cargo, () => /^\[package\]\n(?:(?!\[).*\n)*?version = "([^"]+)"/m.exec(read(cargo))?.[1]],
  [lock, () => /\nname = "widget-wall-desktop"\nversion = "([^"]+)"/.exec(read(lock))?.[1]],
  ['package.json', () => json('package.json').version],
  ['package-lock.json', () => json('package-lock.json').version],
  ['package-lock.json (root package)', () => json('package-lock.json').packages[''].version],
  ['wall/package.json', () => json('wall/package.json').version],
  ['wall/package-lock.json', () => json('wall/package-lock.json').version],
  ['wall/package-lock.json (root package)', () => json('wall/package-lock.json').packages[''].version],
];

const problems = [];
const found = places.map(([name, get]) => {
  try {
    return [name, get()];
  } catch {
    return [name, undefined];
  }
});
const version = found[0][1];
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) problems.push(`${found[0][0]}: no plain x.y.z version`);
for (const [name, v] of found.slice(1)) {
  if (v !== version) problems.push(`${name}: ${v ?? 'no version'}, expected ${version}`);
}
if (opts.tag !== null && opts.tag !== `v${version}`) problems.push(`The tag is not v${version}, the version in the files`);

// The section runs from "## 1.2.3" (a date may follow) to the next "## ".
let lines = [];
try {
  lines = read('CHANGELOG.md').split('\n');
} catch {
  // Reported below as a missing section.
}
const start = lines.findIndex((l) => l.startsWith('## ') && l.slice(3).split(/\s/)[0] === version);
const rest = start < 0 ? [] : lines.slice(start + 1);
const end = rest.findIndex((l) => l.startsWith('## '));
const section = (end < 0 ? rest : rest.slice(0, end)).join('\n').trim();
if (!section) problems.push(`CHANGELOG.md: no text under "## ${version}"`);

if (problems.length) {
  for (const p of problems) console.error(p);
  process.exit(1);
}
if (opts.notes !== null) writeFileSync(opts.notes, `${section}\n`);
console.log(version);
