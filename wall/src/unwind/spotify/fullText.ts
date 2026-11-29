/**
 * A name the card has to shorten with an ellipsis keeps its whole text as a native title tooltip. Set when the
 * pointer reaches the text (the one place where it is known whether the text is cut), and cleared again when it is not.
 */
export function showFullText(target: EventTarget): void {
  let el = target instanceof HTMLElement ? target : null;
  while (el && !el.classList.contains('sp-card')) {
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === 'ellipsis') {
      const full = (el.textContent ?? '').trim();
      if (el.title !== full) el.title = full;
      return;
    }
    el = el.parentElement;
  }
}
