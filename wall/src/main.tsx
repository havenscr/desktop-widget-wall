import './styles/tokens.css';
import './styles/app.css';
import './styles/frame.css';
import './styles/work.css';
import './styles/home.css';
import './styles/shelf.css';
import './styles/tasks.css';
import './styles/meet.css';
import './styles/meet-tasks.css';
import './styles/ask.css';
import './styles/ribbon.css';
import './styles/agents.css';
import './styles/unwind.css';
import './styles/unwind-work.css';
import './styles/vibe.css';
import './styles/screens-off.css';
import './styles/ytmusic.css';
import './styles/ownlists.css';
import './styles/songspage.css';
import './styles/channelpage.css';
import './styles/zen.css';
import './styles/signals.css';
import './styles/tools.css';
import './styles/onair.css';
import './styles/onair2.css';
import './styles/studio.css';
import './ui/scrollbar.css';
// Last: the picked look wins over each switch's own resting look.
import './styles/picked.css';
import { startIfTop } from './ui/topWindow';

// The wall never runs inside a frame (content in a player frame could otherwise load it there
// with full command access). Everything that installs a listener or calls a command lives in
// `boot.tsx`, which is imported only when this is the top window.
startIfTop(window, () => import('./boot'));
