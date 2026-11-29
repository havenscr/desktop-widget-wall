/**
 * A name the card has to shorten (an ellipsis, or a line clamp) keeps its whole text as a native title tooltip. The title is
 * set when the pointer reaches the text, the one place where it is known whether the text is cut. Titles this file sets are
 * marked with `data-full-text`; a title it did not set (a button's own tip) is never touched.
 */
const OWN = 'data-full-text';

function isCut(el: HTMLElement): boolean {
  const wide = el.scrollWidth > el.clientWidth + 1;
  const tall = el.scrollHeight > el.clientHeight + 1;
  if (!wide && !tall) return false;
  const cs = getComputedStyle(el);
  return (wide && cs.textOverflow === 'ellipsis') || (tall && cs.webkitLineClamp !== 'none' && cs.webkitLineClamp !== '');
}

function drop(el: HTMLElement): void {
  el.removeAttribute('title');
  el.removeAttribute(OWN);
}

export function showFullText(target: EventTarget): void {
  let el = target instanceof HTMLElement ? target : null;
  while (el && !el.classList.contains('sp-card')) {
    const own = el.hasAttribute(OWN);
    if (el.title && !own) return;
    if (isCut(el)) {
      const full = (el.textContent ?? '').trim();
      if (el.title !== full) el.title = full;
      el.setAttribute(OWN, '');
      return;
    }
    if (own) drop(el);
    el = el.parentElement;
  }
}

/** Drops each title this file set inside the card whose text changed or is no longer cut; the next hover sets the ones still needed. */
export function refreshFullText(card: HTMLElement): void {
  for (const el of card.querySelectorAll<HTMLElement>(`[${OWN}]`)) if (el.title !== (el.textContent ?? '').trim() || !isCut(el)) drop(el);
}

/** Keeps the titles true when the card's words or size change under a resting pointer (no hover fires then). */
export function watchFullText(card: HTMLElement): () => void {
  const mutations = new MutationObserver(() => refreshFullText(card));
  mutations.observe(card, { childList: true, characterData: true, subtree: true });
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => refreshFullText(card));
  sizes?.observe(card);
  return () => {
    mutations.disconnect();
    sizes?.disconnect();
  };
}
