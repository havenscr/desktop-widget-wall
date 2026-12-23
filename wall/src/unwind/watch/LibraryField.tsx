import type { InputHTMLAttributes, RefObject } from 'react';
import { IconSearch } from '@tabler/icons-react';

/** The big panel's search box, at its one place in the bar: the Library's own and a channel's. `onSubmit` is Enter. */
export function LibraryField({ field, label, onSubmit, ...input }: { field: RefObject<HTMLInputElement | null>; label: string; onSubmit: () => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'onSubmit'>) {
  return (
    <form className="lib-field" role="search" onSubmit={(e) => (e.preventDefault(), onSubmit())}>
      <IconSearch size={20} stroke={1.8} aria-hidden="true" className="lib-fieldicon" />
      <input ref={field} className="lib-filter" placeholder={label} aria-label={label} spellCheck={false} autoComplete="off" maxLength={4096} {...input} />
    </form>
  );
}
