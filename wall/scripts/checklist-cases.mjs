// Writes src-tauri/src/wall2_checklist_cases.json: what AE Tasks' own checklist.js makes of each notes text below, so the Rust port
// (src-tauri/src/wall2_checklist.rs) is checked against the real parser, never against expectations written by hand.
//
//   node wall/scripts/checklist-cases.mjs /path/to/task-store/webapp/static/checklist.js
//
// checklist.js lives in the task app's repository and is not copied here. Run this again whenever that file changes, and commit the JSON.
import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const src = process.argv[2];
if (!src) {
  console.error('usage: node wall/scripts/checklist-cases.mjs <path to checklist.js>');
  process.exit(2);
}
const { splitChecklist } = await import(pathToFileURL(resolve(src)).href);

const CASES = [
  // From task-store tests/js/checklist.test.mjs.
  '- [ ] pull Q3 numbers\n- [x] book the room\n\nThen some prose that mentions - [ ] a checkbox mid-body.',
  '## Notes\n\nnothing ticked here',
  '- [ ] ungrouped first\n## Packing\n- [ ] passport\n- [x] charger',
  '- [ ] one\n## Two\n- [x] three\n\nfree prose\n',
  '- [ ] a\n## G\n- [ ] b\n',
  '- [ ] pull Q3 numbers (due 2026-09-11 15:00 · 30m)',
  '- [ ] pull Q3 numbers (due 2026-09-11 * 30m)',
  '- [ ] ring the vet (she is back on Tuesday)',
  '- [ ] x (due 2026-02-30)',
  '- [ ] draft the deck (due 2026-09-11 09:00 · 45m)',
  '- [x] a\n- [ ] b\n- [ ] c\n',
  // Empty and plain notes.
  '',
  'just prose',
  '\n\n- [ ] a blank line first is prose',
  // Bullets, boxes, spacing.
  '* [ ] star bullet\n- [X] capital X\n-   [x]   wide gaps\n-\t[ ]\ttab gaps',
  '- [ ]no space after the box\n- [ ] \n- [x]',
  '-[ ] no space after the dash',
  '- [y] not a box state',
  '+ [ ] plus is not a bullet',
  // Depth: two spaces a level, tabs count two, capped at 4.
  '- [ ] top\n  - [ ] one\n    - [ ] two\n\t\t\t- [ ] three by tabs\n            - [ ] six deep\n - [ ] one space',
  // Blank lines inside the run, and before prose.
  '- [ ] a\n\n- [ ] b\n\n\n- [ ] c\n\nprose',
  '- [ ] a\n   \n## G\n- [ ] b',
  '- [ ] a\n\n## Notes\nprose under a heading',
  '- [ ] a\n\n',
  // Headings.
  '- [ ] a\n## Design ##\n- [ ] b',
  '- [ ] a\n### Deeper\n- [ ] b',
  '- [ ] a\n##NoSpace\n- [ ] b',
  '- [ ] a\n##   \n- [ ] b',
  '  ##   Indented heading   \n- [ ] b\n## Second\n- [x] c\n## Third\n- [ ] d',
  '## G\n- [ ] a\n## H\nprose\n- [ ] b',
  '## G\n\n- [ ] a blank between heading and item',
  '## G1\n## G2\n- [ ] two headings in a row',
  '- [ ] a\n## Trailing heading',
  // CRLF: AE treats \r as text, `.` does not match it, and GROUP_RE eats it.
  '- [ ] pull Q3 numbers\r\n- [x] book the room\r\n\r\nprose\r\n',
  '## Packing\r\n- [ ] passport\r\n- [x] charger',
  '- [ ]\r\n- [x]\r\n- [ ] text\r\n',
  '- [ ]\rhidden behind a carriage return',
  '- [ ] a\n\r\n- [ ] b',
  '- [ ] a\n## G\r\n- [ ] b',
  '- [ ] lone cr\rin the middle',
  // Other whitespace and separators.
  '- [ ] no-break space after the dash\n- [ ] no-break space after the box',
  '﻿- [ ] byte order mark first',
  '\u0085- [ ] next line char first',
  '- [ ] line separator',
  '- [ ] after the box',
  '- [ ] 　ideographic space text　',
  '## G \n- [ ] paragraph separator after heading',
  // Meta tails.
  '- [ ] a (due 2026-09-11)\n- [ ] b (30m)\n- [ ] c (60m+)\n- [ ] d (1h)\n- [ ] e (2h)\n- [ ] f (due 2026-09-11 9:05)',
  '- [ ] g (due 2026-09-11T09:05 · 15m)\n- [ ] h (DUE 2026-09-11 t09:05)\n- [ ] i (due 2026-09-11 24:00)\n- [ ] j (due 2026-02-29)\n- [ ] k (due 2028-02-29)',
  '- [ ] l (due 0050-01-01)\n- [ ] m (30m · 45m)\n- [ ] n (due 2026-01-01 · due 2026-01-02)\n- [ ] o ()\n- [ ] p ( · )',
  '- [ ] q (outer (inner) 30m)\n- [ ] r (30m) trailing words\n- [ ] s(30m)\n- [ ] t   (30m)   \n- [ ] (30m)',
  '- [ ] u (due 2026-13-01)\n- [ ] v (due 2026-09-11 12:60)\n- [ ] w (20m)\n- [ ] x (·30m·)',
  // Duplicate lines in two groups (a tick must not land on the wrong one after a shift).
  '## A\n- [ ] same line\n## B\n- [ ] same line\n- [x] other',
  // A long grouped list.
  Array.from({ length: 4 }, (_, g) => [`## Group ${g + 1}`, ...Array.from({ length: 10 }, (_, i) => `- [${(g * 10 + i) % 3 === 0 ? 'x' : ' '}] item ${g * 10 + i + 1}`)].join('\n')).join('\n') + '\n\nnotes below',
];

const out = CASES.map((notes) => {
  const { items, rest } = splitChecklist(notes);
  return { notes, items: items.map(({ done, text, due, estimate, group, depth }) => ({ done, text, due, estimate, group, depth })), rest };
});
const here = dirname(fileURLToPath(import.meta.url));
const dest = resolve(here, '../../src-tauri/src/wall2_checklist_cases.json');
writeFileSync(dest, JSON.stringify(out, null, 1) + '\n');
console.log(`wrote ${out.length} cases to ${dest}`);
