/**
 * The one seam every pin picture passes through before it is drawn. It is the identity here; the development mock
 * replaces it to draw a picture from the address, so no review page or test loads a picture host.
 */
export const pinArt = {
  src: (address: string): string => address,
};

/** Addresses that failed to load this session: their pin falls back to the gradient and glyph, with no badge. */
const failed = new Set<string>();

export function artFailed(address: string): boolean {
  return failed.has(address);
}

export function markArtFailed(address: string): void {
  failed.add(address);
}

/**
 * YouTube's grey stand-in for a picture it does not have. It loads without an error, at 120 by 90; a list's own cover is square and a
 * video's `mqdefault` frame is 320 by 180. Not for an address that may be a real 120 by 90 picture (a video's `default` frame).
 */
export const isStandIn = (img: HTMLImageElement): boolean => img.naturalWidth === 120 && img.naturalHeight === 90;

/** Tests only. */
export function resetArtFailed(): void {
  failed.clear();
}
