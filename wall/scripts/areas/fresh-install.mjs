// A fresh install (`?fresh=1`): the dev mock reports every connector as not set up and turns on the per-feed off modes.
// What a new install shows: cards without a connector are gone, and the Home, Meet and Tasks keys leave the rail, so a
// request for one of those places lands on Work.

const at = encodeURIComponent('2026-11-11T10:24:00-08:00');
const base = (hz, extra = '') => `hz=${hz}&at=${at}&clock=review&weather=ok&fresh=1${extra ? '&' + extra : ''}`;
const state = (screen, name, query, expect) => ({ screen, name: `fresh install: ${name}`, query, custom: true, expect });

export default {
  name: 'fresh-install',
  gallery: {
    states: [
      state('work', 'Work', base('work'), ['Work']),
      state('home', 'Home with tasks on (Moods, Sound and the ring hidden, Chores shown)', base('home', 'screen=home&on=tasks'), ['Around the house']),
      state('meet', 'Meet with calendar on', base('meet', 'screen=meet&on=calendar'), ['Meet']),
      state('home', 'Home (its key is hidden, so Work shows)', base('home', 'screen=home'), ['Work']),
      state('meet', 'Meet (its key is hidden, so Work shows)', base('meet', 'screen=meet'), ['Work']),
      state('tasks', 'Tasks (its key is hidden, so Work shows)', base('work', 'screen=tasks'), ['Work']),
      state('work', 'Tools, Health', base('work', 'tools=health'), ['All fresh']),
      state('work', 'Tools, Connections', base('work', 'tools=connections'), ['0 of 9 set up', 'Not set up']),
      state('work', 'Tools, Lights and home (share needs a service)', base('work', 'tools=lights'), ['Needs a share service']),
      state('onair', 'On Air live', base('onair', 'screen=onair&oamode=live&yt=live'), ['Show timer', 'Studio lights']),
      state('onair', 'On Air idle', base('onair', 'screen=onair&oamode=idle'), ['Next show notes', 'Studio lights']),
      { screen: 'work', name: 'Tools, Connections (all set up)', query: `hz=work&at=${at}&clock=review&weather=ok&tools=connections`, custom: true, expect: ['9 of 9 set up', 'Set up'] },
    ],
  },
};
