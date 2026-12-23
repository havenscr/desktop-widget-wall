import type { FocusEvent, MouseEvent } from 'react';
import { tip } from '../../ui/HoverTip';

/** Whether the text of `el` is cut: by an ellipsis on its one line, or past its last line. */
const isCut = (el: Element | null) => !!el && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);

/**
 * The hover tip of a control or a text whose name may be cut: the full name (read from the element matching `sel`, or the
 * control itself) over `line`, what a tap does. A name shown whole gives the line alone, or no tip when there is none.
 */
export function nameTip(full: string, line?: string, sel?: string) {
  const at = (el: Element) => {
    const cut = isCut(sel ? el.querySelector(sel) : el);
    if (!cut && !line) return null;
    return tip(cut ? <div className="sp-tipline"><b>{full}</b>{line ? <span>{line}</span> : null}</div> : line, { beside: '.w-card, .lib' });
  };
  return {
    ...tip(line),
    onMouseEnter: (e: MouseEvent) => at(e.currentTarget)?.onMouseEnter(e),
    onFocus: (e: FocusEvent) => at(e.currentTarget)?.onFocus(e),
  };
}
