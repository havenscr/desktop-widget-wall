import { act, fireEvent, screen } from '@testing-library/react';

/** The music card's search field: closed behind the header's search icon until it is tapped (see `HeaderSearch.tsx`). Opens it if needed. */
export async function searchField(): Promise<HTMLInputElement> {
  if (!screen.queryByRole('searchbox')) await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Search (Spotify|YouTube Music)$/ })));
  return screen.getByRole('searchbox') as HTMLInputElement;
}
