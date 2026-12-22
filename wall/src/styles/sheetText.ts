// @ts-ignore node's own file calls; only tests load this file, and vitest blanks a stylesheet imported as text.
import { readFileSync } from 'node:fs';

const tokens = readFileSync('src/styles/tokens.css', 'utf8') as string;

/** The shared steps of `tokens.css` that stand for a plain value: corners and text sizes. */
const STEPS = new Map<string, string>();
for (const m of tokens.matchAll(/^\s*(--(?:r|fs)-[\w-]+):\s*([^;]+);/gm)) STEPS.set(m[1], m[2].trim());

/** For tests only: a stylesheet's text with each corner and text step written as its value, so a test can read the size a rule draws. */
export const withSteps = (css: string): string => css.replace(/var\((--(?:r|fs)-[\w-]+)\)/g, (use, name: string) => STEPS.get(name) ?? use);
