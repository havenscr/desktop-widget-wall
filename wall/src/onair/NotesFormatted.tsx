import { Fragment, type ReactNode } from 'react';
import { IconCheck } from '@tabler/icons-react';
import { useListEdge } from '../ui/useListEdge';
import { parseNotes, type Block, type Span } from './notesMd';
import { useOnAirStore } from './store';

/** A line's spans as React elements. Never HTML: text is text, and a link is a button that opens only what the parser kept (http, https, mailto). */
function Spans({ spans, open }: { spans: Span[]; open: (url: string) => void }): ReactNode {
  return spans.map((s, i) => {
    switch (s.t) {
      case 'text':
        return <Fragment key={i}>{s.v}</Fragment>;
      case 'code':
        return <code key={i} className="oa-md-code">{s.v}</code>;
      case 'b':
        return <strong key={i}><Spans spans={s.c} open={open} /></strong>;
      case 'i':
        return <em key={i}><Spans spans={s.c} open={open} /></em>;
      case 's':
        return <s key={i}><Spans spans={s.c} open={open} /></s>;
      case 'a':
        return s.href === null ? (
          <Fragment key={i}><Spans spans={s.c} open={open} /></Fragment>
        ) : (
          <button key={i} type="button" className="oa-md-link" onClick={() => open(s.href!)}>
            <Spans spans={s.c} open={open} />
          </button>
        );
    }
  });
}

function Row({ b, open }: { b: Block; open: (url: string) => void }) {
  switch (b.k) {
    case 'heading':
      return <li className={`oa-note oa-md-h oa-md-h${b.level}`}><Spans spans={b.spans} open={open} /></li>;
    case 'rule':
      return <li className="oa-md-rule" role="separator" />;
    case 'quote':
      return <li className="oa-note oa-md-quote"><span><Spans spans={b.spans} open={open} /></span></li>;
    case 'check':
      return (
        <li className="oa-note oa-md-check" style={{ paddingLeft: b.depth * 28 }}>
          <i className={`oa-box${b.done ? ' done' : ''}`} role="img" aria-label={b.done ? 'Done' : 'Not done'}>
            {b.done && <IconCheck size={16} stroke={3} aria-hidden="true" />}
          </i>
          <span className={b.done ? 'oa-md-done' : undefined}><Spans spans={b.spans} open={open} /></span>
        </li>
      );
    case 'number':
      return (
        <li className="oa-note oa-md-num" style={{ paddingLeft: b.depth * 28 }}>
          <i className="oa-n" aria-hidden="true">{b.n}.</i>
          <span><Spans spans={b.spans} open={open} /></span>
        </li>
      );
    case 'bullet':
      return (
        <li className="oa-note" style={{ paddingLeft: b.depth * 28 }}>
          <i className={`oa-dot${b.depth > 0 ? ' sub' : ''}`} aria-hidden="true" />
          <span><Spans spans={b.spans} open={open} /></span>
        </li>
      );
  }
}

/** The notes as formatted text at one size, scrolling with the wall's scroll bar and a soft fade at the foot. */
export function NotesFormatted({ notes }: { notes: string[] }) {
  const openLink = useOnAirStore((s) => s.openLink);
  const edge = useListEdge([notes.join('\u0000')]);
  const blocks = parseNotes(notes);
  return (
    <ul className={`oa-notes oa-notes-fmt ${edge.className}`} ref={edge.ref} onScroll={edge.onScroll} tabIndex={0} aria-label="Notes">
      {blocks.map((b, i) => (
        <Row key={i} b={b} open={(u) => void openLink(u)} />
      ))}
    </ul>
  );
}
