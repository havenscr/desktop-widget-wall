// A fresh install (`?fresh=1`): the dev mock reports every connector as not set up and turns on the per-feed off modes.
// Today's states only (the shipped look before anything hides); the hiding PRs change these pictures on purpose.

const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const base = (hz, extra = '') => `hz=${hz}&at=${at}&clock=review&weather=ok&fresh=1${extra ? '&' + extra : ''}`;
const state = (screen, name, query, expect) => ({ screen, name: `fresh install: ${name}`, query, custom: true, expect });

export default {
  name: 'fresh-install',
  gallery: {
    states: [
      state('work', 'Work', base('work'), ['Work']),
      state('meet', 'Meet', base('meet', 'screen=meet'), ['Meet']),
      state('tasks', 'Tasks', base('work', 'screen=tasks'), ['Tasks']),
      state('work', 'Tools, Health', base('work', 'tools=health'), ['All fresh']),
      state('work', 'Tools, Connections', base('work', 'tools=connections'), ['0 of 9 set up', 'Not set up']),
      state('onair', 'On Air live', base('onair', 'screen=onair&oamode=live&yt=live'), ['Show timer', 'Studio lights']),
      state('onair', 'On Air idle', base('onair', 'screen=onair&oamode=idle'), ['Next show notes', 'Studio lights']),
      { screen: 'work', name: 'Tools, Connections (all set up)', query: `hz=work&at=${at}&clock=review&weather=ok&tools=connections`, custom: true, expect: ['9 of 9 set up', 'Set up'] },
    ],
  },
};
