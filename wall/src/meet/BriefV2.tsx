import {
  IconAddressBook,
  IconCalendar,
  IconEdit,
  IconEye,
  IconEyeOff,
  IconFile,
  IconFlag,
  IconList,
  IconMail,
  IconMessage,
  IconPin,
  IconRepeat,
  IconTag,
  IconUsers,
  IconX,
} from "@tabler/icons-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { openBriefItem, type BriefOut } from "../bridge/meetBrief";
import { tip } from "../ui/HoverTip";
import { BUILDING_LINE, NOT_CHECKED, shortDate } from "./briefModel";
import {
  capsOf,
  cardOf,
  headerOf,
  progressLine,
  type CardModel,
  type SectionKey,
  type ThreadRow,
} from "./briefV2Model";
import type { Meeting, Person } from "./model";
import {
  CALL_TYPES,
  MAX_NOTE,
  sharpenKey,
  togglePin,
  toggleHide,
  useSharpen,
  type Sharpen,
} from "./sharpen";

const STEP_WORD = { done: "done", wait: "waiting", next: "next" } as const;

function Sec({
  icon: I,
  title,
  when,
  children,
}: {
  icon: typeof IconMail;
  title: string;
  when?: string | null;
  children: ReactNode;
}) {
  return (
    <div className="meet-sec mb-sec">
      <div className="meet-sec-hd" role="heading" aria-level={3}>
        <I size={16} stroke={2} aria-hidden="true" />
        {title}
        {when && <span className="meet-sec-when">{when}</span>}
      </div>
      {children}
    </div>
  );
}

/** The header row: icon, Brief, the person (or series) and the dim line after it, and optional keys at the right. */
export function BriefHead({
  icon,
  who,
  sub,
  right,
}: {
  icon: "person" | "series";
  who: string;
  sub: string[];
  right?: ReactNode;
}) {
  const I = icon === "series" ? IconRepeat : IconAddressBook;
  return (
    <div className="meet-isl-hd mb-hd">
      <span className="meet-isl-ico">
        <I size={22} stroke={1.8} aria-hidden="true" />
      </span>
      <span className="k meet-k meet-isl-k">Brief</span>
      <span
        className="meet-brief-strip ellipsis"
        {...tip([who, ...sub].join(" · "))}
      >
        {who}
        {sub.length > 0 && (
          <span className="meet-brief-dim">{` · ${sub.join(" · ")}`}</span>
        )}
      </span>
      {right && <span className="mb-hd-r">{right}</span>}
    </div>
  );
}

/** Why this call: one line, the reason cut with an ellipsis, the source label padded at the right. */
export function WhyLine({
  text,
  source,
}: {
  text: string;
  source: string | null;
}) {
  return (
    <div className="mb-why" {...tip(`Why this call: ${text}`)}>
      <IconCalendar size={16} stroke={2} aria-hidden="true" />
      <b>Why this call:</b>
      <span className="mb-why-t">{text}</span>
      {source && <span className="mb-why-s">{source}</span>}
    </div>
  );
}

function Settle({ m, cap }: { m: CardModel; cap: number }) {
  if (m.settle.length === 0) return null;
  return (
    <Sec icon={IconList} title={m.settleTitle} when={m.settleWhen}>
      <div className="mb-ois">
        {m.settle.slice(0, cap).map((o) => (
          <div
            key={`${o.n}-${o.title}`}
            className="mb-oi"
            data-detail={o.detail ? "true" : undefined}
          >
            <span className="mb-oi-n">{m.recurring ? "" : o.n}</span>
            <span className="mb-oi-t ellipsis" {...tip(o.title)}>
              {o.title}
            </span>
            {o.chip ? (
              <span className={`mb-chip ${o.chip.tone}`}>{o.chip.label}</span>
            ) : (
              <span />
            )}
            {o.detail && (
              <span className="mb-oi-d ellipsis" {...tip(o.detail)}>
                {o.detail}
              </span>
            )}
          </div>
        ))}
      </div>
    </Sec>
  );
}

function Stands({ m, cap }: { m: CardModel; cap: number }) {
  if (m.stands.length === 0) return null;
  return (
    <Sec icon={IconFlag} title="Where it stands">
      <div className="mb-steps">
        {m.stands.slice(0, cap).map((s, i) => (
          <div key={`${s.step}-${i}`} className="mb-st" data-state={s.state}>
            <span className="mb-dot" aria-label={STEP_WORD[s.state]} />
            <b className="ellipsis">{s.step}</b>
            {s.when && (
              <span className="mb-st-w">{shortDate(`${s.when}T12:00:00`)}</span>
            )}
          </div>
        ))}
      </div>
    </Sec>
  );
}

function Threads({
  m,
  cap,
  onOpen,
}: {
  m: CardModel;
  cap: number;
  onOpen: (r: ThreadRow) => void;
}) {
  // With every thread hidden the header stays, with its count, so the pin pop-over can bring them back.
  const [all, setAll] = useState(false);
  if (m.threads.length === 0 && m.hiddenCount === 0) return null;
  const more = m.threads.length - cap;
  const shown = all && more > 0 ? m.threads : m.threads.slice(0, cap);
  return (
    <Sec
      icon={IconMail}
      title="Threads"
      when={m.hiddenCount > 0 ? `${m.hiddenCount} hidden` : null}
    >
      <div className={all && more > 0 ? "mb-th-all" : undefined}>
        {shown.map((r) => {
          const I =
            r.icon === "chat" ? IconMessage : r.pinned ? IconPin : IconMail;
          return (
            <button
              key={r.id}
              type="button"
              className="mb-th"
              data-pinned={r.pinned ? "true" : undefined}
              onClick={() => onOpen(r)}
              {...tip(`${r.title}\nClick to read it`)}
            >
              <I size={18} stroke={1.8} aria-hidden="true" />
              <span className="mb-th-t ellipsis">{r.title}</span>
              <span className="mb-th-n">{r.count}</span>
              <span className="mb-th-s ellipsis">
                {r.unverified && (
                  <span className="meet-brief-tag">{NOT_CHECKED}</span>
                )}
                {r.sub}
              </span>
            </button>
          );
        })}
      </div>
      {more > 0 && (
        <button
          type="button"
          className="mb-more mb-more-btn"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all
            ? "Show fewer"
            : `+ ${more} more ${more === 1 ? "thread" : "threads"}`}
        </button>
      )}
    </Sec>
  );
}

/** A file from a brief item opens in its own app (as v1 did); a name from the digest alone has nothing to open and stays static. */
function Files({ m, cap, out }: { m: CardModel; cap: number; out: BriefOut }) {
  const [fail, setFail] = useState(false);
  if (m.files.length === 0) return null;
  return (
    <Sec icon={IconFile} title="Files">
      {m.files.slice(0, cap).map((f, i) => {
        const openKey = f.id
          ? out.items.find((x) => x.id === f.id)?.openKey
          : undefined;
        const body = (
          <>
            <IconFile size={18} stroke={1.8} aria-hidden="true" />
            <span className="mb-th-t ellipsis">{f.name}</span>
            <span className="mb-th-n" />
            <span className="mb-th-s ellipsis">{f.sub}</span>
          </>
        );
        if (!openKey) {
          return (
            <div key={`${f.name}-${i}`} className="mb-th" data-static="true">
              {body}
            </div>
          );
        }
        const open = () => {
          setFail(false);
          openBriefItem(openKey).catch(() => setFail(true));
        };
        return (
          <button
            key={`${f.id}-${i}`}
            type="button"
            className="mb-th"
            onClick={open}
            {...tip(`${f.name}\nOpen it in its own app`)}
          >
            {body}
          </button>
        );
      })}
      {fail && <span className="meet-notice meet-xs">Could not open it</span>}
    </Sec>
  );
}

function Since({ m }: { m: CardModel }) {
  if (!m.since) return null;
  return (
    <Sec icon={IconRepeat} title="Since last session" when={m.since.when}>
      <div className="mb-bul">
        {m.since.bullets.map((b, i) => (
          <div key={`${b}-${i}`} className="mb-bul-i">
            {b}
          </div>
        ))}
      </div>
    </Sec>
  );
}

function Coming({ people }: { people: readonly Person[] }) {
  if (people.length === 0) return null;
  return (
    <Sec icon={IconUsers} title="Coming">
      <div className="mb-pp">
        {people.slice(0, 4).map((p, i) => (
          <span key={`${p.name}-${i}`} className="mb-p1 ellipsis">
            {p.name}
          </span>
        ))}
      </div>
    </Sec>
  );
}

export type Pop = "type" | "pin" | "note" | null;

/** The sharpen row: call type, pin (and hide) a thread, a private note; Since last session for a series. All wall only. */
function SharpenRow({
  m,
  s,
  set,
  pop,
  setPop,
  titleOf,
  canPin,
}: {
  m: CardModel;
  s: Sharpen;
  set: (c: Partial<Sharpen>) => void;
  pop: Pop;
  setPop: (p: Pop) => void;
  titleOf: (thread: string) => string | null;
  canPin: boolean;
}) {
  const pinned = s.pins[0] ? titleOf(s.pins[0]) : null;
  const btn = (
    p: Exclude<Pop, null>,
    on: boolean,
    I: typeof IconTag,
    label: string,
    help: string,
  ) => (
    <button
      type="button"
      className="meet-btn mb-sbtn"
      data-set={on ? "true" : undefined}
      aria-expanded={pop === p}
      onClick={() => setPop(pop === p ? null : p)}
      {...tip(help)}
    >
      <I size={16} stroke={2} aria-hidden="true" />
      <span className="ellipsis">{label}</span>
    </button>
  );
  return (
    <div className="mb-sharp">
      <span className="mb-sharp-lab">Sharpen</span>
      {btn(
        "type",
        !!s.type,
        IconTag,
        s.type ? `Call: ${s.type}` : "What is this call?",
        "Tell the brief what this call is; it reorders to suit",
      )}
      {canPin &&
        btn(
          "pin",
          !!pinned || s.hidden.length > 0,
          IconPin,
          pinned ? `Pinned: ${pinned}` : "Pin a thread",
          "Pin a thread to lead the brief, or hide one",
        )}
      {btn(
        "note",
        !!s.note,
        IconEdit,
        s.note ? "Edit note" : "Add a note",
        "A note only you see, kept on this wall",
      )}
      {m.recurring && (
        <button
          type="button"
          className="meet-btn mb-sbtn"
          data-set={s.since ? "true" : undefined}
          aria-pressed={s.since}
          onClick={() => set({ since: !s.since })}
          {...tip("Show what came in since the last session")}
        >
          <IconRepeat size={16} stroke={2} aria-hidden="true" />
          Since last session
        </button>
      )}
    </div>
  );
}

function NotePop({
  initial,
  onSave,
  onClose,
}: {
  initial: string;
  onSave: (t: string) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState(initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <>
      <div className="mb-pop-q">A note for this brief (only you see it)</div>
      <textarea
        ref={ref}
        className="mb-pop-ta"
        value={text}
        maxLength={MAX_NOTE}
        placeholder="For example: the goal is a signed plan by Friday"
        onChange={(e) => setText(e.target.value)}
        aria-label="Your note"
      />
      <div className="mb-pop-row">
        <button type="button" className="meet-btn" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="meet-btn cy"
          onClick={() => {
            onSave(text.trim());
            onClose();
          }}
        >
          Save
        </button>
      </div>
    </>
  );
}

function Popover({
  pop,
  m,
  s,
  set,
  onClose,
  all,
}: {
  pop: Exclude<Pop, null>;
  m: CardModel;
  s: Sharpen;
  set: (c: Partial<Sharpen>) => void;
  onClose: () => void;
  all: ThreadRow[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (
        ref.current &&
        !ref.current.contains(t) &&
        !(t instanceof Element && t.closest(".mb-sharp"))
      )
        onClose();
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down);
    };
  }, [onClose]);
  let inner: ReactNode = null;
  if (pop === "type") {
    inner = (
      <>
        <div className="mb-pop-q">
          What is this call? The brief reorders to suit it.
        </div>
        <div className="mb-pop-opts">
          {CALL_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              className="mb-opt"
              data-on={s.type === t ? "true" : undefined}
              onClick={() => {
                set({ type: s.type === t ? null : t });
                onClose();
              }}
            >
              {t}
            </button>
          ))}
        </div>
      </>
    );
  } else if (pop === "pin") {
    const rows = all.filter((r) => r.thread);
    inner = (
      <>
        <div className="mb-pop-q">
          Pin a thread so it always leads this brief
        </div>
        <div className="mb-pop-list">
          {rows.map((r) => {
            const hidden = s.hidden.includes(r.thread!);
            const lead = s.pins[0] === r.thread;
            return (
              <div
                key={r.id}
                className="mb-pin-row"
                data-hidden={hidden ? "true" : undefined}
              >
                <button
                  type="button"
                  className="mb-opt mb-pin-t"
                  data-on={lead ? "true" : undefined}
                  onClick={() => set(togglePin(s, r.thread!))}
                >
                  <IconPin size={16} stroke={2} aria-hidden="true" />
                  <span className="ellipsis">{r.title}</span>
                </button>
                <button
                  type="button"
                  className="mb-hide"
                  aria-label={hidden ? `Show ${r.title}` : `Hide ${r.title}`}
                  onClick={() => set(toggleHide(s, r.thread!))}
                  {...tip(
                    hidden
                      ? "Show it in the brief again"
                      : "Hide it from this brief",
                  )}
                >
                  {hidden ? (
                    <IconEye size={18} stroke={1.8} aria-hidden="true" />
                  ) : (
                    <IconEyeOff size={18} stroke={1.8} aria-hidden="true" />
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </>
    );
  } else {
    inner = (
      <NotePop
        initial={s.note}
        onSave={(note) => set({ note })}
        onClose={onClose}
      />
    );
  }
  return (
    <div
      ref={ref}
      className="mb-pop"
      role="dialog"
      aria-label={
        pop === "type"
          ? "Call type"
          : pop === "pin"
            ? "Pin a thread"
            : "Your note"
      }
      data-pop={pop}
    >
      <button
        type="button"
        className="mb-pop-x"
        aria-label="Close"
        onClick={onClose}
      >
        <IconX size={16} stroke={2} aria-hidden="true" />
      </button>
      {inner}
      {m.recurring && pop !== "note" && (
        <div className="mb-pop-foot">
          Kept for every meeting in this series, on this wall only.
        </div>
      )}
    </div>
  );
}

/**
 * The Meet v2 brief card body: why line, two columns in the order the call type asks for, and the sharpen row. A thread
 * row asks the island to open the reader.
 */
export function BriefV2({
  out,
  meeting,
  people,
  onOpen,
}: {
  out: BriefOut;
  meeting: Meeting;
  people: readonly Person[];
  onOpen: (r: ThreadRow) => void;
}) {
  const key = sharpenKey(meeting, !!out.series?.recurring);
  const [s, set] = useSharpen(key);
  const [pop, setPop] = useState<Pop>(null);
  const now = Date.now();
  const invited = people.length + (meeting.details?.peopleMore ?? 0);
  const m = cardOf(out, { now, title: meeting.title, invited, sharpen: s });
  const all = cardOf(out, {
    now,
    title: meeting.title,
    invited,
    sharpen: { ...s, hidden: [], pins: [] },
  }).threads;
  const caps = capsOf(m);
  const titleOf = (t: string) => all.find((r) => r.thread === t)?.title ?? null;
  const part = (k: SectionKey) => {
    if (k === "settle") return <Settle key={k} m={m} cap={caps.settle} />;
    if (k === "since") return <Since key={k} m={m} />;
    if (k === "stands") return <Stands key={k} m={m} cap={caps.stands} />;
    if (k === "threads")
      return <Threads key={k} m={m} cap={caps.threads} onOpen={onOpen} />;
    if (k === "files")
      return <Files key={k} m={m} cap={caps.files} out={out} />;
    return <Coming key={k} people={people} />;
  };
  return (
    <>
      <BriefHead icon={m.icon} who={m.who} sub={m.sub} />
      {m.why && <WhyLine text={m.why.text} source={m.why.source} />}
      <div className="mb-body">
        <div className="mb-col">
          {s.note && (
            <div className="mb-note ellipsis2">
              <b>Your note:</b> {s.note}
            </div>
          )}
          {m.left.map(part)}
          {m.owed.length > 0 && (
            <div className="mb-note mb-owed ellipsis2">
              <b>Owed by you:</b> {m.owed.join(" · ")}
            </div>
          )}
          {m.quiet && <div className="mb-quiet">{m.quiet}</div>}
        </div>
        <div className="mb-col">{m.right.map(part)}</div>
      </div>
      <SharpenRow
        m={m}
        s={s}
        set={set}
        pop={pop}
        setPop={setPop}
        titleOf={titleOf}
        canPin={all.some((r) => r.thread)}
      />
      {pop && (
        <Popover
          pop={pop}
          m={m}
          s={s}
          set={set}
          onClose={() => setPop(null)}
          all={all}
        />
      )}
    </>
  );
}

/** While the brief builds: the header from `header`, the spinner and the counts, and quiet bars. Never the no-history line. */
export function BriefBuilding({
  out,
  title,
}: {
  out: BriefOut;
  title: string;
}) {
  const h = headerOf(out);
  return (
    <>
      <BriefHead
        icon={out.series?.recurring ? "series" : "person"}
        who={h.who ?? title}
        sub={h.sub}
      />
      <div className="mb-body" data-one="true">
        <div className="mb-col">
          <div className="mb-bld" role="status">
            <span className="mb-spin" aria-hidden="true" />
            <div>
              {BUILDING_LINE}
              <small>{progressLine(out.progress)}</small>
            </div>
          </div>
          <div className="mb-skel" aria-hidden="true">
            {[70, 92, 84, 60, 88].map((w) => (
              <i key={w} style={{ width: `${w}%` }} />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
