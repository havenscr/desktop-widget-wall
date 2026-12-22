// @ts-ignore node's own calls; the test runs the release check on the real files and on broken copies.
import { spawnSync } from 'node:child_process';
// @ts-ignore see above
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
// @ts-ignore see above
import { tmpdir } from 'node:os';
import { afterEach, expect, it } from 'vitest';

/** Vitest runs from the `wall` folder, so the repository root is one folder up. */
const FILES = ['CHANGELOG.md', 'package.json', 'package-lock.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock', 'wall/package.json', 'wall/package-lock.json'];
const made: string[] = [];

const check = (...args: string[]) => {
  const r = spawnSync('node', ['../scripts/release-check.mjs', ...args], { encoding: 'utf8' });
  return { code: r.status as number, out: (r.stdout as string).trim(), err: r.stderr as string };
};

/** A copy of the files that carry the version, with one of them changed. */
const copyWith = (file: string, change: (text: string) => string): string => {
  const dir: string = mkdtempSync(`${tmpdir()}/release-check-`);
  made.push(dir);
  mkdirSync(`${dir}/src-tauri`);
  mkdirSync(`${dir}/wall`);
  for (const f of FILES) cpSync(`../${f}`, `${dir}/${f}`);
  // A Windows checkout may have CRLF line ends; the changes below are written with LF.
  const before = (readFileSync(`${dir}/${file}`, 'utf8') as string).replace(/\r\n/g, '\n');
  const after = change(before);
  expect(after).not.toBe(before);
  writeFileSync(`${dir}/${file}`, after);
  return dir;
};

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true });
});

it('has one version in every file that carries it, and a changelog section for it', () => {
  const r = check();
  expect(r.err).toBe('');
  expect(r.code).toBe(0);
  expect(r.out).toMatch(/^\d+\.\d+\.\d+$/);
});

it('accepts only the tag of that version', () => {
  const version = check().out;
  expect(check('--tag', `v${version}`).code).toBe(0);
  for (const tag of [version, 'v9.9.9', `v${version}-rc.1`, `v${version}.1`]) expect(check('--tag', tag).code).toBe(1);
});

it.each(FILES.filter((f) => f !== 'CHANGELOG.md' && f !== 'src-tauri/tauri.conf.json'))('names %s when its version differs', (file) => {
  const version = check().out;
  const own = file.endsWith('Cargo.lock') ? `name = "widget-wall-desktop"\nversion = "${version}"` : version;
  const r = check('--root', copyWith(file, (t) => t.replace(own, own.replace(version, '9.9.9'))));
  expect(r.code).toBe(1);
  expect(r.err).toContain(file);
});

it('reads files with CRLF line ends', () => {
  const dir = copyWith('CHANGELOG.md', (t) => `${t}\n`);
  for (const f of FILES) writeFileSync(`${dir}/${f}`, (readFileSync(`${dir}/${f}`, 'utf8') as string).replace(/\r?\n/g, '\r\n'));
  expect(check('--root', dir)).toEqual({ code: 0, out: check().out, err: '' });
});

it('refuses an option it does not know', () => {
  for (const key of ['--nope', '--toString']) expect(check(key, 'x').code).toBe(2);
});

it('refuses a version with no changelog text, and writes the section as notes', () => {
  const version = check().out;
  expect(check('--root', copyWith('CHANGELOG.md', (t) => t.replace(`## ${version}`, `## ${version}0`))).err).toContain('CHANGELOG.md');
  const dir = copyWith('CHANGELOG.md', (t) => t.replace(`## ${version}`, `## 99.0.0\n\nNewer.\n\n## ${version} (2030-01-01)\n\nOnly this.\n\n## 0.0.1`));
  expect(check('--root', dir, '--notes', `${dir}/notes.md`).code).toBe(0);
  expect(readFileSync(`${dir}/notes.md`, 'utf8')).toBe('Only this.\n');
});
