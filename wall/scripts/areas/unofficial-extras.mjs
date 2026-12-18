// The Unofficial extras group in Tools: a new install (all four off) and an old one (all four on). The web view's two
// come from `?extras=fresh|legacy`, the native two from the existing `ytm=` and `ytdisc=` knobs.

const Q = (knobs) => `hz=work&at=${encodeURIComponent('2026-11-11T10:24:00-08:00')}&clock=review&weather=ok&tools=extras&${knobs}`;
const state = (name, query, expect) => ({ screen: 'work', name: `unofficial extras: ${name}`, query, custom: true, expect });
const NOTE = 'Each uses a service in a way its terms do not allow. They start off. Each can stop working at any time, and none of them uses your sign-ins.';
const NAMES = ['Spotify public page reads', 'YouTube as sound only', 'YouTube Music search', 'YouTube Music Discover'];

export default {
  name: 'unofficial-extras',
  gallery: {
    states: [
      state('a new install, all four off', Q('extras=fresh&ytm=off&ytdisc=off'), ['Unofficial extras', '0 of 4 on', NOTE, ...NAMES, "against YouTube's terms", "Spotify's developer terms"]),
      state('an old install, all four on', Q('extras=legacy&ytm=ok&ytdisc=ok'), ['Unofficial extras', '4 of 4 on', NOTE, ...NAMES, '!0 of 4 on']),
    ],
  },
};
