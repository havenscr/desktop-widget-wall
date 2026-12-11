// Runs one-shot headless Chromium commands for the review scripts with a time limit.
//
// Now and then the browser loses its page process and then waits for ever (a headless browser
// in dump mode does not exit by itself after that). Each run therefore has a time limit; on a
// timeout the WHOLE browser (its own child processes too) is killed and the run is tried again,
// up to three tries in all. Only processes this module started are ever killed: each browser
// runs in its own process group (on Windows the tree is stopped with taskkill) and the group is
// killed by its id, never by program name, and only while the browser is still running (an id
// of a process that has gone may belong to someone else by now).
//
// When the browser's own process has exited but a child of it lingers (holding the output pipe),
// the group is never signalled by its id. Instead, on Linux, /proc is read for the members that
// remain: a process counts only when its group id is the browser's, it started no earlier than the
// browser, and the group has not been seen empty before (a number that is free again may be reused
// by an unrelated group). Each is killed by its own pid. Where /proc does not exist (macOS,
// Windows) nothing extra is done in that case: a lingering child there is not cleaned up.
//
// Temporary files: every try gets its own temporary folder, made here and handed to the browser
// as its temporary location (TMPDIR, TEMP and TMP) and as its cache location (XDG_CACHE_HOME).
// Chromium keeps its own `org.chromium.*` scratch folder and its temporary `scoped_dir*` profile
// there, so a killed browser leaves nothing in the system temporary folder, and the folder is
// removed after the browser has stopped. The cache location matters as much: a headless full
// Chromium started without `--user-data-dir` writes each temporary profile's disk cache to
// `$XDG_CACHE_HOME/<browser>-headless/scoped_dir*` (about 600 KB), and never removes it, even on
// a clean exit. With the user's own cache location that left one folder in ~/.cache per run.
// The user's fontconfig cache is linked into the per-try folder (Linux only), so fonts are not
// rescanned on every try (that cold scan added about 0.4 s per page on the box); removing the
// folder removes the link, not the fontconfig cache. This was chosen over `--user-data-dir`
// because this Chromium build never exits in dump mode when that flag is given, so the page's
// behaviour and output would change.
//
// WALL_CHROME_LIMIT_MS=<ms> replaces the time limit per try of EVERY caller (the default is 45 s;
// echo-calm asks for 240 s and fit:home for 90 s, and the variable replaces those too).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const DEFAULT_LIMIT_MS = 45_000;
const TRIES = 3;
const live = new Set();
const cleanups = new Set();
let hooked = false;

/** Thrown after the last try failed (or the browser could not run at all). The caller prints and sets its exit code. */
export class ChromeRunError extends Error {
  constructor(message, { crashed = false } = {}) {
    super(message);
    this.name = 'ChromeRunError';
    this.crashed = crashed; // the browser itself died (a signal or a non-zero exit): worth another try
  }
}

/** True only for a child that is still running and has a real process id (a positive whole number). */
export function canKill(child) {
  return !!child && Number.isInteger(child.pid) && child.pid > 0 && child.exitCode === null && child.signalCode === null;
}

const groups = new Map(); // child -> { pgid, start, emptied }: groups of browsers this module (or the gallery) started

/** Fields of /proc/<pid>/stat as { state, pgid, start }, or null (no /proc, or the process is gone). */
function procStat(pid) {
  try {
    const t = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const f = t.slice(t.lastIndexOf(')') + 2).split(' ');
    return { state: f[0], pgid: Number(f[2]), start: Number(f[19]) };
  } catch {
    return null;
  }
}

/** Remember a just-started browser's group id (its own pid: it leads the group) and start time. Linux only; elsewhere a no-op. */
export function trackGroup(child) {
  if (!child || !Number.isInteger(child.pid) || child.pid <= 0 || process.platform === 'win32') return;
  const st = procStat(child.pid);
  if (!st || st.pgid !== child.pid || !Number.isFinite(st.start)) return;
  groups.set(child, { pgid: child.pid, start: st.start, emptied: false });
  child.once('exit', () => sweepGroup(child));
}

/**
 * After the browser's own process has exited: kill, by its own pid, every live process still in its group
 * that started no earlier than the browser. Returns the pids it signalled. Never signals a group id.
 * `kill` is for tests.
 */
export function sweepGroup(child, kill = (pid) => process.kill(pid, 'SIGKILL')) {
  const g = groups.get(child);
  if (!g || g.emptied || canKill(child)) return [];
  let names;
  try {
    names = readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  } catch {
    return [];
  }
  const hit = [];
  for (const n of names) {
    const pid = Number(n);
    if (pid === process.pid) continue;
    const st = procStat(pid);
    if (!st || st.state === 'Z' || st.pgid !== g.pgid || st.start < g.start) continue;
    hit.push(pid);
    try {
      kill(pid);
    } catch {
      /* already gone */
    }
  }
  if (hit.length === 0) g.emptied = true;
  return hit;
}

/** Sweep a group (see sweepGroup) until nothing is left in it, waiting up to 5 s; then forget it. */
export async function reapGroup(child, kill) {
  for (let i = 0; i < 50; i++) {
    if (sweepGroup(child, kill).length === 0) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  groups.delete(child);
}

function defaultKill(pid) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  else process.kill(-pid, 'SIGKILL');
}

/** Kill a running child and everything it started. Does nothing for a child that has exited. `kill` is for tests. */
export function killTree(child, kill = defaultKill) {
  if (!canKill(child)) return false;
  try {
    kill(child.pid);
  } catch {
    /* already gone */
  }
  return true;
}

/** Register work to do when the script exits or is interrupted (for example removing its temporary folder). Must be quick and safe to run twice. */
export function onCleanup(fn) {
  hook();
  cleanups.add(fn);
}

function cleanupAll() {
  for (const rec of live) {
    killTree(rec.child);
    sweepGroup(rec.child);
    rmSync(rec.dir, { recursive: true, force: true });
  }
  live.clear();
  for (const child of [...groups.keys()]) sweepGroup(child);
  for (const fn of cleanups) {
    try {
      fn();
    } catch {
      /* best effort */
    }
  }
}

function hook() {
  if (hooked) return;
  hooked = true;
  process.on('exit', cleanupAll);
  for (const [sig, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
    process.on(sig, () => {
      cleanupAll();
      process.exit(code);
    });
  }
}

function stopped(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) resolve();
    else child.once('exit', resolve);
  });
}

// Links the user's fontconfig cache into `dir`, which becomes the browser's XDG_CACHE_HOME.
// Best effort: without the link the browser only rebuilds the font cache inside `dir`.
function linkFontCache(dir) {
  if (process.platform !== 'linux') return;
  const fonts = join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'fontconfig');
  try {
    if (existsSync(fonts)) symlinkSync(fonts, join(dir, 'fontconfig'));
  } catch {
    // the link is only a speed-up
  }
}

async function once(chrome, args, limitMs, maxBuffer, hang) {
  const dir = mkdtempSync(join(tmpdir(), 'wall-chrome-'));
  linkFontCache(dir);
  const cmd = hang ? process.execPath : chrome;
  const argv = hang
    ? ['-e', "require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1e3)'],{stdio:'ignore'});setInterval(()=>{},1e3)"]
    : args;
  const child = spawn(cmd, argv, {
    stdio: ['ignore', 'pipe', 'ignore'],
    detached: process.platform !== 'win32',
    env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir, XDG_CACHE_HOME: dir },
  });
  trackGroup(child);
  const rec = { child, dir };
  live.add(rec);
  try {
    return await new Promise((resolve, reject) => {
      const chunks = [];
      let size = 0;
      let over = false;
      const timer = setTimeout(() => resolve({ timedOut: true, child }), limitMs);
      child.stdout.on('data', (d) => {
        size += d.length;
        if (size > maxBuffer) over = true;
        else chunks.push(d);
      });
      child.once('error', (e) => {
        clearTimeout(timer);
        reject(new ChromeRunError(`the browser could not start: ${e.message}`));
      });
      child.once('close', (code, sig) => {
        clearTimeout(timer);
        if (over) reject(new ChromeRunError('the browser printed more than the allowed output'));
        else if (code !== 0) reject(new ChromeRunError(`the browser exited with ${sig ?? `code ${code}`}`, { crashed: true }));
        else resolve({ out: Buffer.concat(chunks).toString('utf8') });
      });
    });
  } finally {
    killTree(child); // a no-op when it has already exited
    live.delete(rec); // forget the handle: no later hook can reach it
    await Promise.race([stopped(child), new Promise((r) => setTimeout(r, 5000))]);
    await reapGroup(child); // a child that outlived the browser's own process
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

/**
 * Run `chrome args` and return its standard output. `label` names the state in messages.
 * `limitMs` is the time limit per try (default 45 s). After the last try a ChromeRunError is thrown.
 * `tries` is how many times to try (default 3).
 * `hang` is for the proof script only: the first `hang` tries are replaced by a process that sleeps for ever.
 */
export async function runChrome(chrome, args, { label = '', maxBuffer = 64 * 1024 * 1024, limitMs: limit = DEFAULT_LIMIT_MS, hang = 0, tries: maxTries = TRIES } = {}) {
  hook();
  const limitMs = Number(process.env.WALL_CHROME_LIMIT_MS || limit);
  // Each retry waits half the first limit longer: a page that is only slow (a machine with many builds running, load 50 and more) gets the time it needs, while one that never answers still ends the run.
  const tryMs = (n) => limitMs + Math.round(limitMs * 0.5) * (n - 1);
  const secs = (n) => Math.round(tryMs(n) / 1000);
  const name = label ? ` (${label})` : '';
  for (let n = 1; n <= maxTries; n++) {
    let r;
    try {
      r = await once(chrome, args, tryMs(n), maxBuffer, n <= hang);
    } catch (e) {
      // A browser that crashed (for example with SIGTRAP on a busy machine) is tried again like one that hung.
      if (!(e instanceof ChromeRunError) || !e.crashed) throw e;
      if (n < maxTries) {
        console.log(`  retry ${n}: ${e.message}${name}`);
        continue;
      }
      throw new ChromeRunError(`${e.message} on all ${maxTries} tries${name}`);
    }
    if (!r.timedOut) return r.out;
    if (n < maxTries) console.log(`  retry ${n}: the browser did not answer in ${secs(n)} s${name}`);
  }
  throw new ChromeRunError(`the browser did not answer in ${secs(maxTries)} s after ${maxTries} tries${name}`);
}
