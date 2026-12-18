import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { loadSettings } from '../settings/settings';
import { choosePlaceNames, usePlaceNames } from '../settings/placeNames';
import { PlaceNames } from './PlaceNames';

afterEach(() => {
  localStorage.clear();
  usePlaceNames.setState({ home: 'Home', office: 'Office' });
});

it('saves the two names, takes defaults for empty fields and blocks a bad one', () => {
  render(<PlaceNames />);
  const home = screen.getByLabelText('Home name') as HTMLInputElement;
  const office = screen.getByLabelText('Office name') as HTMLInputElement;
  const save = screen.getByText('Save') as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(home, { target: { value: ' Flat ' } });
  fireEvent.click(save);
  expect(loadSettings().placeNames).toEqual({ home: 'Flat', office: 'Office' });
  expect(usePlaceNames.getState().home).toBe('Flat');
  fireEvent.change(office, { target: { value: 'x'.repeat(25) } });
  expect(save.disabled).toBe(true);
  expect(screen.getByRole('alert')).toBeTruthy();
  fireEvent.change(office, { target: { value: '' } });
  fireEvent.change(home, { target: { value: '' } });
  fireEvent.click(save);
  expect(loadSettings().placeNames).toEqual({ home: 'Home', office: 'Office' });
  expect(choosePlaceNames({ home: 'A', office: 'B' })).toEqual({ home: 'A', office: 'B' });
});
