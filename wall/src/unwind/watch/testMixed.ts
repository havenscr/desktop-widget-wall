import type { YtMixedSearch, YtPage, YtVideo } from '../../music/youtube';

/**
 * Tests only. Wraps a mock written for the video-only search (an answer of `{ items }`) as Watch's mixed search: the
 * same videos, no channel, no playlists. The wrapper takes the same arguments, so a test can still read the words sent.
 */
export function asMixed(answer: (args?: any) => unknown, searchesLeft = 87): (args?: unknown) => Promise<YtMixedSearch> {
  return async (args) => {
    const page = (await answer(args)) as Partial<YtPage<YtVideo>> | null;
    return { channel: null, playlists: [], videos: page?.items ?? [], searchesLeft };
  };
}
