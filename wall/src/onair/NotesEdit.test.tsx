import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import css from '../styles/onair.css?raw';
import css2 from '../styles/onair2.css?raw';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetTip } from '../ui/HoverTip';
import { IDLE, type Show } from './model';
import { NotesCard } from './NotesCard';
import { buttonsFor } from './NotesToolbar';
import { useOnAirStore } from './store';

const RICH = ['## Open', 'Say **hello**', '- nested one', '[ ] todo', '[x] done', '1. first', '2. second', '> quoted', '---', 'See [the guide](https://example.com/g) and [bad](javascript:alert) and `code`'];
const show = (notes: string[]): Show => ({ state: 'ok', title: 'T', parts: [{ name: '', minutes: null, notes }], skipped: 0, reason: null, readAt: 1 });

beforeEach(() => {
  resetTip();
  useOnAirStore.setState({ saved: IDLE, show: show(RICH) });
});
afterEach(() => vi.restoreAllMocks());

it('formatted view: each element renders as its own element, at one size, with no "+N more"', () => {
  const { container } = render(<NotesCard title="Notes" />);
  const list = container.querySelector('ul.oa-notes-fmt') as HTMLElement;
  expect(list.querySelector('li.oa-md-h2')?.textContent).toBe('Open');
  expect(list.querySelector('strong')?.textContent).toBe('hello');
  expect(list.querySelectorAll('li.oa-md-check')).toHaveLength(2);
  expect(list.querySelectorAll('.oa-box.done')).toHaveLength(1);
  expect([...list.querySelectorAll('.oa-n')].map((e) => e.textContent)).toEqual(['1.', '2.']);
  expect(list.querySelector('li.oa-md-quote')?.textContent).toBe('quoted');
  expect(list.querySelector('li[role="separator"]')).toBeTruthy();
  expect(list.querySelector('code.oa-md-code')?.textContent).toBe('code');
  expect((list.querySelector('li.oa-note:nth-child(3)') as HTMLElement).style.paddingLeft).toBe('28px');
  expect(list.style.getPropertyValue('--oa-note')).toBe('');
  expect(container.textContent).not.toMatch(/\+\d+ more/);
  expect(container.querySelector('.oa-more')).toBeNull();
});

it('formatted view scrolls with the wall scroll bar and a fade at the foot, never a browser bar', () => {
  const many = Array.from({ length: 40 }, (_, i) => `Note ${i}`);
  useOnAirStore.setState({ show: show(many) });
  const { container } = render(<NotesCard title="Notes" />);
  const list = container.querySelector('ul.oa-notes-fmt') as HTMLElement;
  expect(list.classList.contains('sb-fade-bottom')).toBe(true);
  expect(list.querySelectorAll('li.oa-note')).toHaveLength(40);
  expect(css).toMatch(/\.oa-notes \{[^}]*overflow-y: auto/);
  expect(css).not.toMatch(/\.oa-notes \{[^}]*scrollbar-width/);
  expect(css).not.toContain('.oa-more');
});

it('a link opens through the store; an unsafe one is plain text with no button', () => {
  const openLink = vi.fn(async () => undefined);
  useOnAirStore.setState({ openLink });
  const { container } = render(<NotesCard title="Notes" />);
  const links = container.querySelectorAll('button.oa-md-link');
  expect(links).toHaveLength(1);
  fireEvent.click(links[0]);
  expect(openLink).toHaveBeenCalledWith('https://example.com/g');
  expect(container.textContent).toContain('bad');
  expect(container.querySelector('a')).toBeNull();
});

it('raw note text is never HTML', () => {
  useOnAirStore.setState({ show: show(['<img src=x onerror=alert(1)> <b>x</b>']) });
  const { container } = render(<NotesCard title="Notes" />);
  expect(container.querySelector('img')).toBeNull();
  expect(container.querySelector('b')).toBeNull();
  expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
});

const edit = () => fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
const box = () => screen.getByLabelText('Notes, one per line') as HTMLTextAreaElement;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const select = (a: number, b: number) => box().setSelectionRange(a, b);

it('each button in the row acts on the selection in the box', () => {
  useOnAirStore.setState({ show: show(['one two']) });
  render(<NotesCard title="Notes" />);
  edit();
  expect(box().value).toBe('- one two');
  select(2, 5);
  press('Bold');
  expect(box().value).toBe('- **one** two');
  press('Bold');
  expect(box().value).toBe('- one two');
  select(2, 5);
  press('Italic');
  expect(box().value).toBe('- *one* two');
  press('Strikethrough');
  expect(box().value).toBe('- *~~one~~* two');
});

it('Heading toggles a ## on the line', () => {
  useOnAirStore.setState({ show: show(['Title']) });
  render(<NotesCard title="Notes" />);
  edit();
  select(0, 0);
  press('Heading');
  expect(box().value).toBe('## Title');
  press('Heading');
  expect(box().value).toBe('Title');
});

it('Ctrl+B runs the same bold as the button', () => {
  useOnAirStore.setState({ show: show(['word']) });
  render(<NotesCard title="Notes" />);
  edit();
  select(2, 6);
  fireEvent.keyDown(box(), { code: 'KeyB', ctrlKey: true });
  expect(box().value).toBe('- **word**');
});

it('at half width the row is six buttons and More, which holds the other nine and the switch', () => {
  render(<NotesCard title="Notes" />);
  edit();
  const row = screen.getByRole('toolbar');
  expect(within(row).getAllByRole('button').map((b) => b.getAttribute('aria-label') ?? b.textContent)).toEqual(['Bold', 'Italic', 'Strikethrough', 'Heading', 'Subheading', 'Quote', 'More formatting']);
  fireEvent.click(screen.getByRole('button', { name: 'More formatting' }));
  const menu = screen.getByRole('menu');
  expect(within(menu).getAllByRole('menuitem').map((b) => b.querySelector('span')?.textContent)).toEqual(['Bullet list', 'Numbered steps', 'Checkbox', 'Outdent', 'Indent', 'Link', 'Code', 'Divider', 'Clear formatting']);
  fireEvent.click(within(menu).getByRole('menuitem', { name: /Checkbox/ }));
  expect(screen.queryByRole('menu')).toBeNull();
  expect(box().value.split('\n')[0]).toBe('- [ ] Open');
});

it('at full width all fifteen buttons show with the Formatted and Markdown switch, and no More', () => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1400, height: 40, top: 0, left: 0, right: 1400, bottom: 40, x: 0, y: 0, toJSON: () => ({}) });
  render(<NotesCard title="Notes" />);
  edit();
  const row = screen.getByRole('toolbar');
  expect(within(row).getAllByRole('button').filter((b) => b.classList.contains('oa-tb-b'))).toHaveLength(15);
  expect(within(row).queryByRole('button', { name: 'More formatting' })).toBeNull();
  expect(within(row).getByRole('button', { name: 'Formatted' })).toBeTruthy();
  expect(within(row).getByRole('button', { name: 'Markdown' }).getAttribute('aria-pressed')).toBe('true');
});

it('the switch shows the draft formatted, with the buttons off, and back to the text with its edits kept', () => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1400, height: 40, top: 0, left: 0, right: 1400, bottom: 40, x: 0, y: 0, toJSON: () => ({}) });
  useOnAirStore.setState({ show: show(['plain']) });
  const { container } = render(<NotesCard title="Notes" />);
  edit();
  fireEvent.change(box(), { target: { value: '## Big\n- **bold** item' } });
  fireEvent.click(screen.getByRole('button', { name: 'Formatted' }));
  expect(screen.queryByLabelText('Notes, one per line')).toBeNull();
  expect(container.querySelector('.oa2-notes-pv li.oa-md-h2')?.textContent).toBe('Big');
  expect(container.querySelector('.oa2-notes-pv strong')?.textContent).toBe('bold');
  expect(screen.getByRole('button', { name: 'Bold' }).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Markdown' }));
  expect(box().value).toBe('## Big\n- **bold** item');
});

it('save round trip: the formatted text saves as lines and the same notes come back formatted', async () => {
  const saved: string[][] = [];
  const saveNotes = vi.fn(async (lines: string[]) => {
    saved.push(lines);
    // What the app does: strip the file's own dash once, keep the rest.
    useOnAirStore.setState({ show: show(lines.map((l) => (l.startsWith('- ') ? l.slice(2) : l))) });
    return null;
  });
  useOnAirStore.setState({ saveNotes, show: show(['old']) });
  const { container } = render(<NotesCard title="Notes" />);
  edit();
  fireEvent.change(box(), { target: { value: '## Head\n- a **b**\n  - sub\n1. step\n- [x] done' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(screen.queryByLabelText('Notes, one per line')).toBeNull());
  expect(saved[0]).toEqual(['- ## Head', '- a **b**', '- - sub', '- 1. step', '- [x] done']);
  expect(container.querySelector('li.oa-md-h2')?.textContent).toBe('Head');
  expect(container.querySelector('li strong')?.textContent).toBe('b');
  expect((container.querySelectorAll('li.oa-note')[2] as HTMLElement).style.paddingLeft).toBe('28px');
  expect(container.querySelector('.oa-md-num .oa-n')?.textContent).toBe('1.');
  expect(container.querySelectorAll('.oa-box.done')).toHaveLength(1);
  // Edit again: the same text comes back.
  edit();
  expect(box().value).toBe('## Head\n- a **b**\n  - sub\n1. step\n- [x] done');
});

it('a button that changes nothing leaves no selection behind: the next keystroke does not jump the caret to the old range', () => {
  useOnAirStore.setState({ show: show(['one two three']) });
  render(<NotesCard title="Notes" />);
  edit();
  select(2, 5);
  fireEvent.keyDown(box(), { code: 'BracketLeft', ctrlKey: true });
  fireEvent.change(box(), { target: { value: '- one two three!' } });
  expect(box().value).toBe('- one two three!');
  expect(box().selectionStart).toBe(box().selectionEnd);
});

it('a button edit goes through the browser insert command so undo works, and falls back to setRangeText where there is none', () => {
  useOnAirStore.setState({ show: show(['one two']) });
  render(<NotesCard title="Notes" />);
  edit();
  select(2, 5);
  // jsdom has no execCommand; this stand-in does what a browser does: replace the selected span and fire input.
  const exec = vi.fn((cmd: string, _ui?: boolean, val?: string) => {
    const ta = box();
    ta.setRangeText(val ?? '', ta.selectionStart, ta.selectionEnd, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return cmd === 'insertText' || cmd === 'delete';
  });
  Object.defineProperty(document, 'execCommand', { value: exec, configurable: true });
  try {
    press('Bold');
    expect(exec).toHaveBeenCalledWith('insertText', false, '**one**');
    expect(box().value).toBe('- **one** two');
    expect(box().selectionStart).toBe(4);
    expect(box().selectionEnd).toBe(7);
  } finally {
    Reflect.deleteProperty(document, 'execCommand');
  }
  // No execCommand: setRangeText plus an input event still lands the edit.
  const spy = vi.spyOn(HTMLTextAreaElement.prototype, 'setRangeText');
  select(4, 7);
  press('Italic');
  expect(spy).toHaveBeenCalled();
  expect(box().value).toBe('- ***one*** two');
});

it('the card carries a class while editing (the idle page opens it over its Get ready cards), and a narrow row keeps fewer buttons beside More', () => {
  const { container } = render(<NotesCard title="Notes" className="oa2-idlenotes" />);
  expect(container.querySelector('section')?.classList.contains('oa2-notes-editing')).toBe(false);
  edit();
  expect(container.querySelector('section')?.classList.contains('oa2-notes-editing')).toBe(true);
  expect(buttonsFor(0)).toBe(6);
  expect(buttonsFor(376)).toBe(6);
  expect(buttonsFor(256)).toBe(4);
  expect(buttonsFor(100)).toBe(1);
  expect(css2).toMatch(/\.oa2-notes-ta \{[^}]*min-height: 120px/);
});

it('a no-op Outdent or Clear leaves the caret exactly where it was, and the next keystroke inserts there', () => {
  useOnAirStore.setState({ show: show(['plain line']) });
  render(<NotesCard title="Notes" />);
  edit();
  select(10, 10);
  fireEvent.keyDown(box(), { code: 'BracketLeft', ctrlKey: true });
  expect([box().selectionStart, box().selectionEnd]).toEqual([10, 10]);
  fireEvent.change(box(), { target: { value: 'plain line' } });
  select(10, 10);
  fireEvent.keyDown(box(), { code: 'Backslash', ctrlKey: true });
  expect(box().value).toBe('plain line');
  expect([box().selectionStart, box().selectionEnd]).toEqual([10, 10]);
  fireEvent.change(box(), { target: { value: 'plain lineQ' } });
  expect(box().value).toBe('plain lineQ');
  expect(box().selectionStart).toBe(box().selectionEnd);
});
