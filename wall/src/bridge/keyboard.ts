import type { KeyboardAbout, KeyboardChange, KeyboardStatus } from '../studio/keyboard/model';
import { invoke } from './tauri';

/** Typed wrappers for the keyboard lights commands (`wall2_keyboard.rs`). Native errors are fixed words. */
export const keyboardStatus = () => invoke<KeyboardStatus>('wall2_keyboard_status');
export const keyboardAbout = () => invoke<KeyboardAbout>('wall2_keyboard_about');
export const keyboardSet = (change: KeyboardChange) => invoke<void>('wall2_keyboard_set', { change });
/** `follow` ends the music on the keyboard when Music sync ends. */
export const keyboardMusic = (on: boolean, follow: boolean) => invoke<void>('wall2_keyboard_music', { on, follow });
