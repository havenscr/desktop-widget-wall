import { reviewNow } from '../../ui/reviewClock';
import { setVideoSrcOverride, type Capture } from '../../shelf/captures';
import { mocks } from '../tauri';
import { knob } from './long';

/**
 * Dev only: the Shelf Captures card's answers, with invented names and placeholder art.
 *
 *   (no knob)           eight captures, newest first: a picture, a GIF, a picture, a video, then older pictures
 *   ?captures=empty     the history file has no captures
 *   ?captures=nohistory ShareX has no history file on this PC
 *   ?captures=gone      the third capture's file was moved or deleted (a dimmed row)
 *   ?captures=gonebig   the newest capture's file was moved or deleted
 *   ?captures=video     the newest capture is a recording (plays a short clip drawn and recorded in the page when the mock starts; other modes have no playable clip)
 *   ?captures=videobad  the newest capture is a recording that cannot be played here
 *   ?captures=long      the newest capture has a very long title and app name
 *   ?captures=big       the newest capture is over the 6 MB thumbnail limit
 *   ?share=nokey|badkey|toobig|missing|failed   Share link answers with that error word instead of a link
 *   ?share=nocopy       Share link uploads but the clipboard fails (the link shows in the chip)
 *   ?share=slow         Share link never answers (the busy state stays)
 *   ?sharekey=none|unreadable   no share key saved on this PC, or one that cannot be read
 *
 * Registered after the other mocks, so a knob wins. Opening, copying and showing a file do nothing.
 */

const clock = reviewNow ?? (() => Date.now());
const MIN = 60_000;

interface Seed {
  title: string;
  app: string;
  kind: Capture['kind'];
  agoMin: number;
  size: number;
  hue: [string, string];
}

const SEEDS: Seed[] = [
  { title: 'Sales overview, region slicer', app: 'Power BI Desktop', kind: 'image', agoMin: 22, size: 412_000, hue: ['#3a2a08', '#f2c811'] },
  { title: 'Release flow, draft three', app: 'Microsoft Edge', kind: 'gif', agoMin: 37, size: 2_400_000, hue: ['#08283a', '#35e6ea'] },
  { title: 'Inbox, flagged for today', app: 'Outlook', kind: 'image', agoMin: 53, size: 188_000, hue: ['#0a1e3a', '#4aa8ff'] },
  { title: 'Agent review walkthrough', app: 'OmniGent', kind: 'video', agoMin: 86, size: 18_700_000, hue: ['#1a1040', '#9a7bff'] },
  { title: 'wall2_captures.rs', app: 'Visual Studio Code', kind: 'image', agoMin: 104, size: 301_000, hue: ['#0a2a22', '#5df2b6'] },
  { title: 'Sprint standup', app: 'Teams', kind: 'image', agoMin: 1500, size: 256_000, hue: ['#2a0a22', '#ff3d9a'] },
  { title: 'Invoice 0042', app: 'Chrome', kind: 'image', agoMin: 2900, size: 97_000, hue: ['#2a1a08', '#ffc24d'] },
  { title: 'Settings, display', app: 'Settings', kind: 'image', agoMin: 4400, size: 143_000, hue: ['#0a2030', '#4fc3f7'] },
];

const EXT: Record<Capture['kind'], string> = { image: 'png', gif: 'gif', video: 'mp4', other: 'bin' };

function build(mode: string | null): Capture[] {
  const base = clock();
  const out: Capture[] = SEEDS.map((s, i) => ({
    id: `cap${i}`,
    fileName: `capture-${String(i + 1).padStart(2, '0')}.${EXT[s.kind]}`,
    title: s.title,
    app: s.app,
    kind: s.kind,
    time: base - s.agoMin * MIN,
    size: s.size,
    exists: true,
  }));
  if (mode === 'gone') out[2] = { ...out[2], exists: false };
  if (mode === 'gonebig') out[0] = { ...out[0], exists: false };
  if (mode === 'video' || mode === 'videobad') out[0] = { ...out[0], kind: 'video', fileName: 'capture-01.mp4', size: 22_300_000 };
  if (mode === 'long') out[0] = { ...out[0], title: 'Quarterly sales overview by region and product line with every slicer and filter open at once', app: 'Power BI Desktop (Preview) - Extended Edition' };
  return out;
}

/** A placeholder picture: a dark gradient with bars in the capture's colour. */
function art(i: number): string {
  const [a, b] = SEEDS[i % SEEDS.length].hue;
  const bars = [0, 1, 2, 3, 4, 5]
    .map((k) => {
      const h = 18 + ((i * 7 + k * 13) % 40);
      return `<rect x="${18 + k * 26}" y="${92 - h}" width="16" height="${h}" rx="3" fill="${b}" opacity="${0.5 + k * 0.08}"/>`;
    })
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 104" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="#07051a"/></linearGradient></defs><rect width="200" height="104" fill="url(#g)"/>${bars}<rect x="10" y="8" width="70" height="8" rx="4" fill="#fff" opacity="0.5"/></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

/** The playable clip the dev recordings show: a gradient drawn on a canvas and recorded for two seconds. Empty until it is ready. */
let clipUrl = '';
function recordClip(): void {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 160;
    canvas.height = 90;
    const g = canvas.getContext('2d');
    if (!g || typeof MediaRecorder === 'undefined') return;
    const stream = canvas.captureStream(12);
    const rec = new MediaRecorder(stream);
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (clipUrl) URL.revokeObjectURL(clipUrl);
      clipUrl = URL.createObjectURL(new Blob(parts, { type: 'video/webm' }));
    };
    let f = 0;
    const id = window.setInterval(() => {
      const grad = g.createLinearGradient((f * 6) % 160, 0, ((f * 6) % 160) + 160, 90);
      grad.addColorStop(0, '#2a6cae');
      grad.addColorStop(1, '#35e6ea');
      g.fillStyle = grad;
      g.fillRect(0, 0, 160, 90);
      if (++f >= 24) {
        window.clearInterval(id);
        rec.stop();
      }
    }, 83);
    rec.start();
  } catch {
    // No recorder here: a recording shows as one that cannot be played.
  }
}

export function registerCapturesMocks(): void {
  const mode = knob('captures');
  if (mode === 'video') recordClip();
  setVideoSrcOverride((c) => (mode === 'videobad' || !clipUrl ? 'data:video/mp4;base64,AAAA' : c.id === 'cap0' || c.id === 'cap3' ? clipUrl : 'data:video/mp4;base64,AAAA'));
  mocks.set('wall2_captures_list', () => {
    if (mode === 'nohistory') throw 'not-found';
    if (mode === 'empty') return [];
    return build(mode);
  });
  mocks.set('wall2_captures_thumb', (args) => {
    const id = Number(String((args as { id?: string } | undefined)?.id ?? '').replace('cap', ''));
    const c = build(mode)[id];
    if (!c || !c.exists) throw 'missing';
    if (c.kind === 'video') throw 'not-image';
    if (mode === 'big' && id === 0) throw 'too-big';
    return art(id);
  });
  mocks.set('wall2_captures_act', () => undefined);
  registerShareMocks();
  stubClipboard();
}

/** The gallery's browser may have no clipboard (or refuse it): Copy image then just succeeds, as the native copy does here. */
function stubClipboard(): void {
  try {
    Object.defineProperty(navigator, 'clipboard', { value: { write: async () => undefined }, configurable: true });
    if (typeof (globalThis as { ClipboardItem?: unknown }).ClipboardItem === 'undefined') {
      (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
        constructor(public items: Record<string, Blob>) {}
      };
    }
  } catch {
    /* the page's own clipboard is used */
  }
}

const SHARE_WORDS: Record<string, string> = { nokey: 'no-key', badkey: 'bad-key', toobig: 'too-big', missing: 'missing', failed: 'failed' };

/** Share link: a made-up link, and the key kept only as "one is set". The key value is dropped as the native side's status drops it. */
function registerShareMocks(): void {
  const how = knob('share');
  const keyKnob = knob('sharekey');
  const key = { set: keyKnob !== 'none' && keyKnob !== 'unreadable', unreadable: keyKnob === 'unreadable' };
  mocks.set('wall2_captures_share', async () => {
    if (how === 'slow') await new Promise<never>(() => undefined);
    const word = how ? SHARE_WORDS[how] : undefined;
    if (word) throw word;
    return { url: 'https://share.example.net/s/k7Qm2x', copied: how !== 'nocopy' };
  });
  mocks.set('wall2_share_key_status', () => ({ set: key.set, unreadable: key.unreadable }));
  mocks.set('wall2_share_key_set', (args) => {
    const t = typeof args?.key === 'string' ? args.key.trim() : '';
    if (!/^[\x21-\x7e]{1,256}$/.test(t)) throw 'invalid';
    key.set = true;
    key.unreadable = false;
  });
  mocks.set('wall2_share_key_forget', () => {
    key.set = false;
    key.unreadable = false;
  });
}
