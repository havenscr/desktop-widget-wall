import type { AskAllAnswer, AskSource } from '../ask';
import { mocks } from '../tauri';

/**
 * Invented answers for Ask anything (`wall2_ask`). `?askall=ok|structured|slow|busy|limit|failing|unverified|empty` picks the state;
 * the default is `ok`. Every name, company and domain here is made up; nothing is a URL, an id or an address.
 */
const mode = (): string => {
  try {
    return new URLSearchParams(globalThis.location?.search ?? '').get('askall') ?? 'ok';
  } catch {
    return 'ok';
  }
};

const ROWS: AskSource[] = [
  { kind: 'mail', title: 'Re: delivery schedule', who: 'Dana Whitlock', domain: 'contosofreight.example', date: '2026-12-02', external: false, unverified: false, preview: 'Moving the second delivery from Jan 6 to Jan 13, as the warehouse is closed that week. Let me know if that breaks your launch.' },
  { kind: 'notes', title: 'Contoso weekly call', who: 'Marcus Veld', domain: '', date: '2026-11-18', external: false, unverified: false, preview: 'Marcus: Jan 13 still works for the launch. Action: Dana to confirm the new date in writing.' },
  { kind: 'chat', title: 'Marcus Veld', who: 'Marcus Veld', domain: '', date: '2026-12-03', external: false, unverified: false, preview: 'Confirmed, Jan 13 it is. Thanks for moving it.' },
];

const UNVERIFIED_ROW: AskSource = {
  kind: 'mail',
  title: 'Action needed: updated payment details for the January invoice and the new remittance account',
  who: 'Accounts team',
  domain: 'contoso-billing.example',
  date: '2026-12-04',
  external: true,
  unverified: true,
  preview: 'Please use our new bank details for the January invoice. Reply to confirm.',
};

const ANSWERS: Record<string, AskAllAnswer> = {
  ok: { a: 'Dana Whitlock moved it from Jan 6 to Jan 13 in her mail of Dec 2. On the Nov 18 call Marcus Veld said Jan 13 still works, and he confirmed it in Teams on Dec 3.', model: 'Sonnet', sources: ROWS },
  unverified: {
    a: 'Dana Whitlock moved it to Jan 13 in her mail of Dec 2, and Marcus Veld confirmed it in Teams on Dec 3. A mail from contoso-billing.example asked on Dec 4 for new bank details; the sender is not verified.',
    model: 'Sonnet',
    sources: [UNVERIFIED_ROW, ROWS[0], ROWS[2]],
  },
  empty: { a: 'Not found. Nothing in your mail, chats, calls or calendar mentions that.', model: 'Sonnet', sources: [] },
  structured: {
    a: 'Dana Whitlock moved the second delivery to Jan 13, and Marcus Veld confirmed it.',
    model: 'Sonnet',
    sources: ROWS,
    s: {
      headline: 'The second delivery moved to Jan 13, and the launch still holds.',
      sections: [
        { title: 'What changed', items: ['Dana Whitlock moved it from Jan 6 to Jan 13 (mail, Dec 2).', 'The warehouse is closed the week of Jan 6.'] },
        { title: 'Still open', items: ['Dana to confirm the new date in writing.', 'Check the launch checklist for anything tied to Jan 6.'] },
      ],
      task: null,
    },
  },
};

export function registerAskMocks(): void {
  mocks.set('wall2_ask', async (args) => {
    if (typeof args?.q !== 'string' || args.q.trim() === '') throw 'failed';
    const m = mode();
    switch (m) {
      case 'slow':
        // Never answers inside a screenshot: the chat stays on "Searching".
        await new Promise((resolve) => setTimeout(resolve, 600_000));
        return ANSWERS.ok;
      case 'busy':
        throw 'busy';
      case 'limit':
        throw 'limit';
      case 'failing':
        throw 'model-off';
      default:
        await new Promise((resolve) => setTimeout(resolve, 400));
        return ANSWERS[m] ?? ANSWERS.ok;
    }
  });
}
