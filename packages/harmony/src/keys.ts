/**
 * The key grammar of the engine contract (`Enter`, `Control+a`, `$`) as
 * HarmonyOS key codes: the codes `uitest uiInput keyEvent` takes and the
 * modifiers a device keyboard holds.
 */

import { EngineError, parseKey, type KeyModifier } from '@e2e-dev/core/engine';

/** A chord as the device takes it: up to two modifiers, then one key code. */
export interface KeyChord {
  readonly codes: readonly number[];
}

/** The code of each modifier of the key grammar, as the device's left-hand key. */
const MODIFIER_CODES: Readonly<Record<KeyModifier, number>> = {
  Shift: 2047,
  Control: 2072,
  Alt: 2045,
  Meta: 2076,
  // A device has no platform convention to pick: Control stands in for either.
  ControlOrMeta: 2072,
};

/** The codes of the named keys of the grammar. */
const NAMED_CODES: Readonly<Record<string, number>> = {
  Enter: 2054,
  Escape: 2070,
  Tab: 2049,
  Backspace: 2055,
  Delete: 2071,
  Insert: 2083,
  Space: 2050,
  ArrowUp: 2012,
  ArrowDown: 2013,
  ArrowLeft: 2014,
  ArrowRight: 2015,
  Home: 2081,
  End: 2082,
  PageUp: 2068,
  PageDown: 2069,
  F1: 2090,
  F2: 2091,
  F3: 2092,
  F4: 2093,
  F5: 2094,
  F6: 2095,
  F7: 2096,
  F8: 2097,
  F9: 2098,
  F10: 2099,
  F11: 2100,
  F12: 2101,
};

/** The code of each printable ASCII character, and whether the device's Shift is held to type it. */
const CHAR_CODES: Readonly<Record<string, [code: number, shift: boolean]>> = {
  '0': [2000, false],
  '1': [2001, false],
  '2': [2002, false],
  '3': [2003, false],
  '4': [2004, false],
  '5': [2005, false],
  '6': [2006, false],
  '7': [2007, false],
  '8': [2008, false],
  '9': [2009, false],
  a: [2017, false],
  b: [2018, false],
  c: [2019, false],
  d: [2020, false],
  e: [2021, false],
  f: [2022, false],
  g: [2023, false],
  h: [2024, false],
  i: [2025, false],
  j: [2026, false],
  k: [2027, false],
  l: [2028, false],
  m: [2029, false],
  n: [2030, false],
  o: [2031, false],
  p: [2032, false],
  q: [2033, false],
  r: [2034, false],
  s: [2035, false],
  t: [2036, false],
  u: [2037, false],
  v: [2038, false],
  w: [2039, false],
  x: [2040, false],
  y: [2041, false],
  z: [2042, false],
  '!': [2001, true],
  '@': [2002, true],
  '#': [2003, true],
  $: [2004, true],
  '%': [2005, true],
  '^': [2006, true],
  '&': [2007, true],
  '*': [2008, true],
  '(': [2009, true],
  ')': [2000, true],
  '-': [2057, false],
  _: [2057, true],
  '=': [2058, false],
  '+': [2058, false],
  '[': [2059, false],
  '{': [2059, true],
  ']': [2060, false],
  '}': [2060, true],
  '\\': [2061, false],
  '|': [2061, true],
  ';': [2062, false],
  ':': [2062, true],
  "'": [2063, false],
  '"': [2063, true],
  '`': [2056, false],
  '~': [2056, true],
  ',': [2043, false],
  '<': [2043, true],
  '.': [2044, false],
  '>': [2044, true],
  '/': [2064, false],
  '?': [2064, true],
};

/** Whether the device keyboard can send `key` at all. */
export function supportedKey(key: string): boolean {
  const parsed = parseKey(key);
  if (parsed === undefined) return false;
  try {
    keyChord(key);
    return true;
  } catch {
    return false;
  }
}

/**
 * The chord a key of the grammar becomes: `UNSUPPORTED_CAPABILITY` for a
 * key the device has no code for, such as a letter outside ASCII (those
 * are typed with `keyboard.type` instead).
 */
export function keyChord(key: string): KeyChord {
  const parsed = parseKey(key);
  if (parsed === undefined) {
    throw new EngineError('UNSUPPORTED_CAPABILITY', `${JSON.stringify(key)} is not a key of the press grammar`, { retryable: false });
  }
  const codes: number[] = [];
  for (const modifier of parsed.modifiers) codes.push(MODIFIER_CODES[modifier]);
  if (parsed.key.kind === 'named') {
    const code = NAMED_CODES[parsed.key.name];
    if (code === undefined) throw new EngineError('UNSUPPORTED_CAPABILITY', `a HarmonyOS device has no key for ${JSON.stringify(key)}`, { retryable: false });
    codes.push(code);
  } else {
    // A capital letter is its lowercase key with Shift held.
    const entry = CHAR_CODES[parsed.key.char] ?? (/[A-Z]/u.test(parsed.key.char) ? CHAR_CODES[parsed.key.char.toLowerCase()] : undefined);
    if (entry === undefined) throw new EngineError('UNSUPPORTED_CAPABILITY', `a HarmonyOS device has no key for ${JSON.stringify(key)}; type it into a field instead`, { retryable: false });
    if ((entry[1] || /[A-Z]/u.test(parsed.key.char)) && !codes.includes(MODIFIER_CODES.Shift)) codes.push(MODIFIER_CODES.Shift);
    codes.push(entry[0]);
  }
  if (codes.length > 3) {
    throw new EngineError('UNSUPPORTED_CAPABILITY', `${JSON.stringify(key)} holds more keys than the device injects at once`, { retryable: false });
  }
  return { codes };
}
