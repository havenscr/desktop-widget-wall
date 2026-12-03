import { reviewNow } from '../../ui/reviewClock';
import { knob, longOr } from './long';
import { mocks } from '../tauri';
import { seedMerge } from '../../agents/merge';

/**
 * Dev only: `?agents=` picks a helper state for review stills and the fit check:
 * `run1`, `run6`, `run12`... (`runN`: that many sessions, every one working, none waiting; `run2ask2` adds two waiting after the two running), `3` (default), `2`, `1`, `0`, `6`, `7`, `12` or `30` sessions from a helper 1.1.0 answer, `helpers`
 * (one idle own turn with agents, a command and a child still running), `ask` (one
 * waiting, with a question), `ask2` (two waiting, one of them not on a card), `4` and `5` (at the limit and one over it), `7idle` (seven open, three working, four idle, each idle one with the seconds the helper gives), `7ask` (seven sessions, the fifth waiting), `12busy` (twelve open, nine working at once, over the limit of 4 since mid morning, one waiting, one failed, one idle, and a helper's run that never counts), `12ask` (twelve sessions, two waiting) and `12staleask` (the same, stale), `staleask` (one waiting, then the answer goes stale), `failed` (one failed), `old`
 * (three lanes as the older helper sends them), `stale`, `off` (not set up) and `down` (set
 * up, not answering). `&limit=0` sends a zero limit (an older helper with none to give): the
 * wall then draws no pips, steps or limit line, only the honest count.
 *
 * Merge states (a helper with the merge route, three cards): `mergeready` (card 3 can be merged, head and all),
 * `mergewhy` (three open PRs that cannot: a draft, 2 of 6 checks failing, conflicts), and `merging`, `merged`, `refused`
 * (the longest line), `mergefailed`, `mergeunknown`, `refusedchanges`, `refusedadmin`, `refusedallowed` (the longest refusal words; card 3 shows that note; the store is seeded in dev only), `mergestale` (card 3 is ready but the answer is old).
 * `&merge=ok|refuse|fail|slow|unknown` picks what `wall2_omni_merge` answers (default `ok` after 1.2 s).
 */
const agentsKnob = (): string => (typeof window !== 'undefined' ? (new URLSearchParams(window.location.search).get('agents') ?? '3') : '3');

/** Twelve invented sessions: title, long title, stage, state, line, next, minutes open. */
const POOL: [string, string, string, string, string, string | null, number][] = [
  ['Voice: iPhone mic fix', 'Voice mode: iPhone microphone permission fix and the dead mic fallback on older phones', 'build', 'working', 'Running web tests, 56 of 89', null, 42],
  ['Friday social card', 'Friday social card with the livestream recap and the new thumbnail set for every channel', 'build', 'working', 'Drawing four thumbnail options', null, 29],
  ['Admin pill polish', 'Admin Center pill polish, the amber ring and the singular labels on every card and list', 'pr', 'review', 'Checks passed. Ready when you are.', null, 120],
  ['Release notes draft', 'Release notes draft for the next public cut with screenshots and the upgrade section', 'plan', 'working', 'running', 'Outline the three headline changes', 8],
  ['Usage meter rework', 'Usage meter rework with one bar per subscription and the reset time in the hover card', 'review', 'review', 'idle', 'Answer the two review comments', 260],
  ['Calendar sync check', 'Calendar sync check across both accounts with the declined meeting filter kept intact', 'build', 'working', 'Comparing two calendar answers', null, 75],
  ['Docs tidy pass', 'Docs tidy pass over the setup guide, the command list and the troubleshooting table', 'live', 'review', 'Merged an hour ago', null, 410],
  ['Theme contrast audit', 'Theme contrast audit on every sky with the small text and the stage colours measured', 'build', 'working', 'idle', 'Measure the night sky values', 190],
  ['Backup script fix', 'Backup script fix for the weekly copy that skipped the newest folder after a rename', 'pr', 'review', 'Waiting on checks', null, 55],
  ['Weekly report', 'Weekly report with the hours, the open items and the three things that slipped', 'plan', 'working', 'running', 'Gather the numbers from the tracker', 14],
  ['Photo export batch', 'Photo export batch for the gallery page with smaller files and the right colour profile', 'build', 'working', 'Exporting 140 of 300', null, 33],
  ['Search index rebuild', 'Search index rebuild after the move, with the old links redirected and checked', 'review', 'review', 'idle', null, 600],
];

/** Card ids the dev merge mock has merged, so the next summary shows them live. */
const mergedDev = new Set<string>();
let seeded = false;
/** The merge note each review state shows on card 3. */
const SEEDED: Record<string, { phase: 'merging' | 'merged' | 'refused' | 'failed' | 'unknown'; reason: string | null; failing: number | null; total: number | null }> = {
  merging: { phase: 'merging', reason: null, failing: null, total: null },
  merged: { phase: 'merged', reason: null, failing: null, total: null },
  refused: { phase: 'refused', reason: 'checking', failing: null, total: null },
  mergefailed: { phase: 'failed', reason: 'signed-out', failing: null, total: null },
  mergeunknown: { phase: 'unknown', reason: null, failing: null, total: null },
  refusedchanges: { phase: 'refused', reason: 'changes-requested', failing: null, total: null },
  refusedadmin: { phase: 'refused', reason: 'not-admin', failing: null, total: null },
  refusedallowed: { phase: 'refused', reason: 'not-allowed', failing: null, total: null },
};

/** `?agents=7idle`: the sessions that work (the rest sit idle). */
const WORKING_7 = [0, 1, 3];

/**
 * The helper summary and the machine numbers, shaped exactly like the Rust commands'
 * answers (`wall2_omni_summary`, `wall2_open_session`, `wall2_machines`). Fictional data.
 * As the helper's answers: `question` is empty and picture options never arrive.
 */
export function registerOmniMocks(): void {
  mocks.set('wall2_omni_summary', () => {
    const AGENTS = agentsKnob();
    if (AGENTS === 'off') throw new Error('not-configured');
    if (AGENTS === 'down') throw new Error('failed');
    // Minutes from now (the review's moment in a review still, `?hz=&at=`).
    const now = reviewNow ? reviewNow() : Date.now();
    const iso = (minsAgo: number) => new Date(now - minsAgo * 60_000).toISOString();
    const id = (i: number) => `a1b2c3d4-${String(i + 1).padStart(4, '0')}`;
    const old = AGENTS === 'old';
    const MERGE_STATES = ['mergeready', 'mergewhy', 'merging', 'merged', 'refused', 'mergefailed', 'mergeunknown', 'mergestale', 'refusedchanges', 'refusedadmin', 'refusedallowed'];
    const mergeState = MERGE_STATES.includes(AGENTS);
    const noLimit = knob('limit') === '0';
    // `runN`: N sessions, every one running (the capsule's dots on Unwind), then `askM` for M more that wait.
    const runN = /^run(\d{1,2})(?:ask(\d{1,2}))?$/.exec(AGENTS);
    const runWait = runN ? Number(runN[2] ?? 0) : 0;
    const count = runN ? Math.max(1, Number(runN[1])) + runWait : { mergestale: 3, mergeready: 3, mergewhy: 3, merging: 3, merged: 3, refused: 3, mergefailed: 3, mergeunknown: 3, refusedchanges: 3, refusedadmin: 3, refusedallowed: 3, '0': 0, '1': 1, '2': 2, '4': 4, '5': 5, '6': 6, '7': 7, '7idle': 7, '7ask': 7, '12': 12, '30': 30, '12ask': 12, '12staleask': 12, '12busy': 12, helpers: 3 }[AGENTS] ?? 3;
    const busy12 = AGENTS === '12busy';
    const idleNamed = AGENTS === '7idle';
    const helperWork = AGENTS === 'helpers';
    const stale = AGENTS === 'mergestale' || AGENTS === 'stale' || AGENTS === 'staleask' || AGENTS === '12staleask';
    const waitOn = runN ? Array.from({ length: runWait }, (_, k) => Number(runN[1]) + k) : busy12 ? [4] : AGENTS === 'ask' || AGENTS === 'ask2' || AGENTS === 'staleask' || old ? [1] : AGENTS === '7ask' ? [4] : AGENTS === '12ask' || AGENTS === '12staleask' ? [1, 4] : [];
    // `6` and `30` sessions: past the twelve the pool starts again, with a number on the title.
    const pool = Array.from({ length: Math.max(POOL.length, count) }, (_, i): (typeof POOL)[number] => {
      const [t, long, ...rest] = POOL[i % POOL.length];
      const n = Math.floor(i / POOL.length) + 1;
      return n === 1 ? POOL[i] : [`${t} ${n}`, `${long} ${n}`, ...rest];
    });
    const all = pool.map(([title, long, stage, state, line, next, mins], i) => {
      const waiting = waitOn.includes(i);
      const failed = (AGENTS === 'failed' && i === 0) || (busy12 && i === 7);
      // `12busy`: everyone works but the waiting one, the failed one and the last (idle).
      const busyIdle = busy12 && (i === 11 || failed);
      const base = {
        id: id(i),
        // Rust caps titles and lines at 80 characters.
        title: longOr(title, long).slice(0, 80),
        stage,
        state: waiting ? 'blocked' : runN ? 'working' : idleNamed ? (WORKING_7.includes(i) ? 'working' : 'review') : busy12 ? (i === 11 ? 'review' : 'working') : state,
        line: (waiting ? 'Waiting on a thumbnail choice' : failed ? 'Two web tests failed' : busy12 && line === 'idle' && !busyIdle ? 'running' : line).slice(0, 80),
        elapsedS: mins * 60,
        waiting,
        pr: i === 0 ? { number: 553, ci: failed ? 'failing' : 'pending', ready: false } : i === 2 ? { number: 561, ci: 'passing', ready: true } : i === 8 ? { number: 570, ci: 'pending', ready: true } : null,
      } as { id: string; title: string; stage: string; state: string; line: string; elapsedS: number; waiting: boolean; pr: Record<string, unknown> | null };
      if (mergeState) {
        const done = mergedDev.has(base.id);
        if (AGENTS === 'mergewhy') {
          base.stage = 'pr';
          base.pr = [
            { number: 553, ci: 'passing', ready: false, draft: true, head: '0123456789ab', gate: 'draft' },
            { number: 558, ci: 'failing', ready: false, draft: false, head: '1123456789ab', gate: 'ci-failing', failing: 2, total: 6 },
            { number: 561, ci: 'passing', ready: false, draft: false, head: '2123456789ab', gate: 'conflicted' },
          ][i] ?? null;
        } else if (i === 0) {
          base.stage = 'build';
          base.pr = null;
        } else if (i === 2) {
          base.stage = done ? 'live' : 'pr';
          base.line = done ? 'Merged just now' : base.line;
          base.pr = { number: 561, ci: 'passing', ready: true, draft: false, head: '2123456789ab', gate: 'ok' };
        }
      }
      if (old) return base;
      const idle = runN ? false : idleNamed ? !WORKING_7.includes(i) : helperWork && i === 0 ? true : busy12 ? busyIdle || waiting : line === 'idle' || waiting;
      return {
        ...base,
        line: helperWork && i === 0 ? 'idle' : base.line,
        live: idle ? 'idle' : 'working',
        idleS: waiting ? 720 : idleNamed && idle ? Math.round(base.elapsedS * 0.6) : null,
        kids: i === 0 ? { total: 3, working: 2, running: helperWork ? 1 : 0 } : i === 5 ? { total: 1, working: 0, running: 0 } : null,
        bg: helperWork && i === 0 ? { agents: 2, shells: 1 } : null,
        waitingSinceS: waiting ? 720 : null,
        next,
        harness: i % 4 === 3 ? 'codex' : 'claude',
        failed,
      };
    });
    const list = count === 1 && !runN ? [all[2]] : all.slice(0, count);
    const shown = old ? all.slice(0, 3) : list;
    // An earlier session that ended today, and (for `ask2`) a waiting one with no card.
    const ended = 'a1b2c3d4-0e0d';
    const extraWait = 'a1b2c3d4-0e0f';
    const waitIds = AGENTS === 'ask2' ? [id(1), extraWait] : waitOn.map(id);
    const firstWait = waitIds[0] ?? null;
    // `12busy`: nine runs started eight minutes apart, so the count climbs past the limit of 4.
    const busyDay = all.flatMap((l, i) => {
      if (waitOn.includes(i)) return [{ lane: l.id, start: iso(130), end: iso(40), kind: 'run' }, { lane: l.id, start: iso(40), end: null, kind: 'wait' }];
      if (i === 7) return [{ lane: l.id, start: iso(200), end: iso(115), kind: 'run' }];
      if (i === 11) return [{ lane: l.id, start: iso(260), end: iso(190), kind: 'run' }];
      return [{ lane: l.id, start: iso(150 - i * 8), end: null, kind: 'run' }];
    });
    // A helper of the first session: in the day log, never a row, never counted.
    busyDay.push({ lane: 'a1b2c3d4-0c01', start: iso(60), end: null, kind: 'run' });
    const day = busy12 ? busyDay : [
      { lane: ended, start: iso(330), end: iso(280), kind: 'done' },
      { lane: id(0), start: iso(264), end: iso(194), kind: 'done' },
      { lane: id(1), start: iso(245), end: iso(140), kind: 'done' },
      { lane: id(2), start: iso(105), end: iso(9), kind: 'done' },
      { lane: id(0), start: iso(42), end: null, kind: 'run' },
      { lane: id(1), start: iso(29), end: iso(12), kind: 'run' },
      { lane: id(1), start: iso(12), end: null, kind: waitOn.includes(1) ? 'wait' : 'run' },
      { lane: id(2), start: iso(8), end: iso(2), kind: 'run' },
      ...shown.slice(3).map((l, k) => ({ lane: l.id, start: iso(150 - k * 12), end: l.waiting ? null : k % 2 ? iso(60 - k * 4) : null, kind: l.waiting ? 'wait' : 'run' })),
    ].filter((d) => d.lane === ended || shown.some((l) => l.id === d.lane) || old);
    const names: Record<string, { title: string; stage: string; state: string }> = {};
    for (const l of shown) names[l.id] = { title: l.title, stage: l.stage, state: l.state };
    names[ended] = { title: 'Morning inbox triage', stage: 'live', state: 'review' };
    if (AGENTS === 'ask2') names[extraWait] = { title: 'Invoice wording check', stage: 'plan', state: 'blocked' };
    const titleOf = (x: string | null) => (x ? (names[x]?.title ?? '') : '');
    const working = busy12 ? 9 : old ? shown.filter((l) => l.state === 'working').length : shown.filter((l) => l.state === 'working' && 'live' in l && l.live !== 'idle').length;
    const busy = busy12
      ? 9
      : old
        ? working
        : shown.filter(
            (l) =>
              l.state === 'working' &&
              'live' in l &&
              (l.live !== 'idle' || ('bg' in l && !!l.bg && (l.bg.agents > 0 || l.bg.shells > 0)) || ('kids' in l && (l.kids?.running ?? 0) > 0)),
          ).length;
    const usage = old
      ? { claudeWeekPct: 62, claude5hPct: 18, weekResetsAt: iso(-3000) }
      : {
          claudeWeekPct: 94,
          claude5hPct: null,
          weekResetsAt: iso(-3000),
          accounts: [
            { provider: 'claude', label: 'Claude 1', weekPct: 41, fiveHourPct: 12, weekResetsAt: iso(-3000) },
            { provider: 'claude', label: 'Claude 2', weekPct: 94, fiveHourPct: null, weekResetsAt: iso(-1500) },
            { provider: 'codex', label: 'Codex', weekPct: stale ? null : 6, fiveHourPct: null, weekResetsAt: iso(-4000) },
          ],
        };
    const summary: Record<string, unknown> = {
      // The answer's own time is this page's clock (the wall treats a helper clock that has not
      // moved for 30 minutes as not reachable). `?clock=review` moves Date.now but not a bare
      // `new Date()`, so it is read from Date.now: then a review still's day spans line up.
      now: new Date(Date.now()).toISOString(),
      tz: 'America/Los_Angeles',
      stale,
      slots: old ? { used: 9, limit: noLimit ? 0 : 4 } : { used: shown.length + 4, limit: noLimit ? 0 : 4, sessions: shown.length, working, busy, helpers: 4 },
      lanes: shown.slice(0, 3),
      parked: 4,
      yourMove: {
        total: waitIds.length,
        first: firstWait ? { sessionId: firstWait, title: titleOf(firstWait), kind: 'gate', since: iso(12), question: AGENTS === 'ask' ? 'Which of the four thumbnails goes on the Friday post?' : '' } : null,
        ...(old ? {} : { ids: waitIds }),
      },
      usage,
      // The concept's day, relative to now: done runs, a short wait, and the live runs.
      day,
      linksAvailable: true,
      system: { cpuPct: 61, ramPct: 48, gpuPct: null, tempC: 52, load1: 1.4, uptimeS: 864_000 },
    };
    if (!old) {
      summary.sessionsList = shown;
      summary.sessions = names;
    }
    if (mergeState) {
      summary.merge = true;
      // The notes of these review states are put in the store once, in dev only.
      const note = SEEDED[AGENTS];
      if (note && !seeded) {
        seeded = true;
        seedMerge({ id: id(2), pr: 561 }, note);
      }
    }
    return summary;
  });
  mocks.set('wall2_omni_merge', async (args) => {
    const id = String(args?.id ?? '');
    const how = knob('merge') ?? 'ok';
    await new Promise((r) => setTimeout(r, how === 'slow' ? 8000 : 1200));
    if (how === 'refuse') return { result: 'refused', reason: 'ci-failing', failing: 2, total: 6 };
    if (how === 'fail') return { result: 'failed', reason: 'github-down', failing: null, total: null };
    if (how === 'unknown') return { result: 'unknown', reason: null, failing: null, total: null };
    mergedDev.add(id);
    return { result: 'merged', reason: null, failing: null, total: null };
  });
  mocks.set('wall2_open_session', async (args) => {
    const id = String(args?.id ?? '');
    if (!/^[a-f0-9-]{8,64}$/.test(id)) throw new Error('Unknown session');
  });
  mocks.set('wall2_focus_omnigent', async (args) => {
    const id = args?.id;
    if (id != null && !/^[a-f0-9-]{8,64}$/.test(String(id))) throw new Error('Unknown session');
  });
  mocks.set('wall2_machines', () =>
    longOr(
      { pc: { cpuPct: 34, gpuPct: 71, ramPct: 58, tempC: knob('pctemp') === 'none' ? null : 61 }, box: knob('box') === 'none' ? null : { cpuPct: 61, gpuPct: null, ramPct: 48, tempC: 52 }, boxStale: false },
      { pc: { cpuPct: 100, gpuPct: 100, ramPct: 100, tempC: 96 }, box: { cpuPct: 100, gpuPct: 100, ramPct: 100, tempC: 104 }, boxStale: false },
    ),
  );
}
