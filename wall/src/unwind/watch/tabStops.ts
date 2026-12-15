/** What Tab reaches inside `box`, in page order. */
export function tabStops(box: HTMLElement): HTMLElement[] {
  return [...box.querySelectorAll<HTMLElement>('button, input, a[href], select, textarea, [tabindex]')].filter((e) => {
    if (e.hasAttribute('disabled') || e.tabIndex < 0) return false;
    const css = getComputedStyle(e);
    return css.display !== 'none' && css.visibility !== 'hidden';
  });
}
