import {
  IconBlockquote, IconBold, IconCheckbox, IconClearFormatting, IconCode, IconDots, IconH2, IconH3, IconIndentDecrease, IconIndentIncrease,
  IconItalic, IconLink, IconList, IconListNumbers, IconSeparatorHorizontal, IconStrikethrough,
} from '@tabler/icons-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { tip } from '../ui/HoverTip';
import { TOOLS, type ToolId } from './notesMd';

const ICONS: Record<ToolId, ReactNode> = {
  bold: <IconBold size={20} />,
  italic: <IconItalic size={20} />,
  strike: <IconStrikethrough size={20} />,
  h2: <IconH2 size={20} />,
  h3: <IconH3 size={20} />,
  quote: <IconBlockquote size={20} />,
  bullet: <IconList size={20} />,
  number: <IconListNumbers size={20} />,
  check: <IconCheckbox size={20} />,
  outdent: <IconIndentDecrease size={20} />,
  indent: <IconIndentIncrease size={20} />,
  link: <IconLink size={20} />,
  code: <IconCode size={20} />,
  rule: <IconSeparatorHorizontal size={20} />,
  clear: <IconClearFormatting size={20} />,
};

/** Buttons that stay on the row at half width; the rest are under More. */
export const HALF_BUTTONS = 6;
/** The row is full width from here: all fifteen buttons and the switch fit. */
export const FULL_ROW_PX = 880;

/** The hover card for a button that must not take the text's focus (and so keeps the selection the edit acts on). */
function keep(content: string) {
  const t = tip(content);
  return { ...t, onMouseDown: (e: React.MouseEvent) => { e.preventDefault(); t.onMouseDown(); } };
}

/** A button's width and the gap between buttons on the row (the CSS says the same). */
const BTN_PX = 40;
const GAP_PX = 6;
/** Under this row width the More menu is a grid of icons, so it fits the card. */
export const NARROW_ROW_PX = 340;

/** The element's width now and as it changes; 0 where nothing can be measured. */
function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setW(el.getBoundingClientRect().width);
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/** How many tool buttons fit on the row next to More: up to HALF_BUTTONS, fewer when the row is narrow (an unmeasured row gets the usual count). */
export function buttonsFor(width: number): number {
  if (width <= 0) return HALF_BUTTONS;
  return Math.max(1, Math.min(HALF_BUTTONS, Math.floor((width + GAP_PX) / (BTN_PX + GAP_PX)) - 1));
}

export type EditMode = 'formatted' | 'markdown';

/** The edit mode's button row above the text: six buttons and More at half width, all fifteen and the Formatted/Markdown switch at full width. */
export function NotesToolbar({ mode, onMode, onTool }: { mode: EditMode; onMode: (m: EditMode) => void; onTool: (id: ToolId) => void }) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const width = useWidth(rowRef);
  const wide = width >= FULL_ROW_PX;
  const narrow = width > 0 && width < NARROW_ROW_PX;
  const [menu, setMenu] = useState(false);
  const off = mode !== 'markdown';
  useEffect(() => {
    if (wide) setMenu(false);
  }, [wide]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setMenu(false);
        }
      } else if (!(e.target instanceof Element && e.target.closest('.oa-tb-wrap'))) setMenu(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close, true);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close, true);
    };
  }, [menu]);
  const shown = wide ? TOOLS : TOOLS.slice(0, buttonsFor(width));
  const rest = wide ? [] : TOOLS.slice(shown.length);
  const hint = (t: (typeof TOOLS)[number]) => (t.keyText ? `${t.label} (${t.keyText})` : t.label);
  const Switch = (
    <div className="oa-tb-sw" role="group" aria-label="Edit as">
      {(['formatted', 'markdown'] as const).map((m) => (
        <button key={m} type="button" className={`oa-tb-swb${mode === m ? ' on' : ''}`} aria-pressed={mode === m} onClick={() => onMode(m)} {...tip(m === 'formatted' ? 'Preview the notes as they will look' : 'Edit the notes as markdown text')}>
          {m === 'formatted' ? 'Formatted' : 'Markdown'}
        </button>
      ))}
    </div>
  );
  return (
    <div className={`oa-tb${narrow ? ' narrow' : ''}`} ref={rowRef} role="toolbar" aria-label="Notes formatting">
      {shown.map((t) => (
        <button key={t.id} type="button" className="oa-tb-b" aria-label={t.label} aria-disabled={off} onClick={() => !off && onTool(t.id)} {...keep(hint(t))}>
          {ICONS[t.id]}
        </button>
      ))}
      {!wide && (
        <span className="oa-tb-wrap">
          <button type="button" className="oa-tb-b oa-tb-more" aria-label="More formatting" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((v) => !v)} {...keep('More formatting')}>
            <IconDots size={20} />
          </button>
          {menu && (
            <div className="oa-tb-menu" role="menu" aria-label="More formatting">
              {rest.map((t) => (
                <button key={t.id} type="button" role="menuitem" aria-label={t.label} className="oa-tb-mi" {...keep(hint(t))} aria-disabled={off} onClick={() => { if (!off) { onTool(t.id); setMenu(false); } }}>
                  {ICONS[t.id]}
                  <span>{t.label}</span>
                </button>
              ))}
              <div className="oa-tb-mi-sw">{Switch}</div>
            </div>
          )}
        </span>
      )}
      {wide && <div className="oa-tb-end">{Switch}</div>}
    </div>
  );
}
