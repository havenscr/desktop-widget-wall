import { useEffect } from 'react';
import { create } from 'zustand';
import { channelErrorText, CHAT_POLL_MS, STATUS_POLL_MS, ytlive, type LiveChannel, type LiveChat, type LiveStatus } from './ytlive';
import { useAwake } from './useNow';

/**
 * The YouTube live state of the new On Air frame. Everything here lives in memory only: no chat text, name or channel is written
 * to a log, to storage or to disk by this file.
 */
export interface YtLiveState {
  channel: LiveChannel | null;
  status: LiveStatus | null;
  chat: LiveChat | null;
  /** True while a channel text is being checked. */
  checking: boolean;
  /** Channel logo URLs by handle; a handle with no logo yet is read again the next time the menu opens (the native cache holds the rate). */
  logos: Record<string, string | null>;
  /** One line after a refused channel text; null when there is none. */
  channelError: string | null;
  loadChannel: () => Promise<void>;
  /** Reads logos for the current chip handles; skipped only when every one already has a logo. */
  loadLogos: (handles: string[]) => Promise<void>;
  setChannel: (text: string) => Promise<boolean>;
  forgetChannel: () => Promise<void>;
  readStatus: (fresh?: boolean) => Promise<void>;
  readChat: () => Promise<void>;
  clearChannelError: () => void;
  reset: () => void;
}

const EMPTY = { logos: {} as Record<string, string | null>, channel: null, status: null, chat: null, checking: false, channelError: null };

/** The logo read in flight, so a menu closed and reopened mid-read shares it. */
let logosInFlight: Promise<void> | null = null;
/** The handles the read in flight was asked for. */
let inFlightHandles: string[] = [];
/** Bumped by reset, so a read started before a sign-out never writes its logos afterwards. */
let logoGen = 0;

export const useYtLive = create<YtLiveState>((set, get) => ({
  ...EMPTY,
  loadChannel: async () => {
    try {
      set({ channel: await ytlive.channel() });
    } catch {
      // The channel line says nothing until a read works.
    }
  },
  loadLogos: (handles) => {
    if (handles.length === 0) return Promise.resolve();
    // A read in flight that was asked for these handles is shared; a handle it did not cover gets one more read after it.
    if (logosInFlight) return handles.every((h) => inFlightHandles.includes(h)) ? logosInFlight : logosInFlight.then(() => get().loadLogos(handles));
    const logos = get().logos;
    if (handles.every((h) => logos[h])) return Promise.resolve();
    const gen = logoGen;
    inFlightHandles = handles;
    let read: Promise<void> | null = null;
    read = (async () => {
      try {
        const next = await ytlive.logos();
        if (gen !== logoGen) return;
        // A logo already shown stays when a later read has none for that handle.
        set((s) => {
          const merged = { ...s.logos };
          for (const [h, v] of Object.entries(next)) if (v !== null || merged[h] === undefined) merged[h] = v;
          return { logos: merged };
        });
      } catch {
        // The initials stay.
      } finally {
        if (logosInFlight === read) logosInFlight = null;
      }
    })();
    logosInFlight = read;
    return read;
  },
  setChannel: async (text) => {
    if (get().checking) return false;
    set({ checking: true, channelError: null });
    try {
      const channel = await ytlive.setChannel(text);
      set({ channel, checking: false, chat: null });
      void get().readStatus(true);
      return true;
    } catch (e) {
      set({ checking: false, channelError: channelErrorText(e) });
      return false;
    }
  },
  forgetChannel: async () => {
    try {
      await ytlive.forgetChannel();
      set({ channel: { set: false, title: null }, status: null, chat: null, channelError: null });
    } catch {
      set({ channelError: 'Could not forget the channel' });
    }
  },
  readStatus: async (fresh) => {
    try {
      const status = await ytlive.status(fresh);
      set((s) => ({ status, chat: status.state === 'live' && status.chat ? s.chat : null }));
    } catch (e) {
      // The last good status stays and goes stale by its own read time; the failure's word goes on it, so the card never reads "no broadcast" after a failed read.
      const word = typeof e === 'string' && e.length > 0 ? e : 'failed';
      set((s) => (s.status ? { status: { ...s.status, word } } : {}));
    }
  },
  readChat: async () => {
    const st = get().status;
    if (!st || st.state !== 'live' || !st.chat) return;
    try {
      set({ chat: await ytlive.chat() });
    } catch {
      // The last good chat stays and goes stale by its own read time.
    }
  },
  clearChannelError: () => set({ channelError: null }),
  reset: () => {
    logoGen += 1;
    logosInFlight = null;
    set({ ...EMPTY });
  },
}));

/**
 * Reads the channel once and the status every 60 seconds, only while On Air shows and the page is awake.
 * Nothing is read while the page is hidden or the display is off.
 */
export function useLivePolling(): void {
  const awake = useAwake();
  useEffect(() => {
    if (!awake) return;
    const s = useYtLive.getState();
    void s.loadChannel();
    void s.readStatus();
    const id = setInterval(() => void useYtLive.getState().readStatus(), STATUS_POLL_MS);
    return () => clearInterval(id);
  }, [awake]);
}

/** Reads the chat every 10 seconds, only while the status says live with a readable chat, the Live page shows and the page is awake. */
export function useChatPolling(): void {
  const awake = useAwake();
  const live = useYtLive((s) => s.status?.state === 'live' && s.status.chat);
  useEffect(() => {
    if (!awake || !live) return;
    void useYtLive.getState().readChat();
    const id = setInterval(() => void useYtLive.getState().readChat(), CHAT_POLL_MS);
    return () => clearInterval(id);
  }, [awake, live]);
}
