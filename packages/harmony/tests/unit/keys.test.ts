import { describe, expect, it } from 'vitest';
import { keyChord, supportedKey } from '../../src/keys.ts';

describe('keyChord', () => {
  it('maps the named keys of the grammar to HarmonyOS key codes', () => {
    expect(keyChord('Enter').codes).toEqual([2054]);
    expect(keyChord('Backspace').codes).toEqual([2055]);
    expect(keyChord('Tab').codes).toEqual([2049]);
    expect(keyChord('ArrowDown').codes).toEqual([2013]);
    expect(keyChord('Escape').codes).toEqual([2070]);
    expect(keyChord('F5').codes).toEqual([2094]);
  });

  it('maps a character, with Shift held for what needs it', () => {
    expect(keyChord('a').codes).toEqual([2017]);
    expect(keyChord('A').codes).toEqual([2047, 2017]);
    expect(keyChord('$').codes).toEqual([2047, 2004]);
    expect(keyChord('+').codes).toEqual([2058]);
    expect(keyChord('5').codes).toEqual([2005]);
  });

  it('maps a chord with its modifiers in the order written', () => {
    expect(keyChord('Control+a').codes).toEqual([2072, 2017]);
    expect(keyChord('Shift+Tab').codes).toEqual([2047, 2049]);
    expect(keyChord('ControlOrMeta+c').codes).toEqual([2072, 2019]);
    expect(keyChord('Alt+Shift+a').codes).toEqual([2045, 2047, 2017]);
  });

  it('refuses a key the device has no code for, and one outside the grammar', () => {
    expect(() => keyChord('Ctrl+a')).toThrow(/not a key of the press grammar/);
    expect(() => keyChord('é')).toThrow(/no key for/);
    expect(() => keyChord('ab')).toThrow(/not a key of the press grammar/);
  });

  it('says which keys the device can send', () => {
    expect(supportedKey('Enter')).toBe(true);
    expect(supportedKey('Control+a')).toBe(true);
    expect(supportedKey('Control+Alt+Delete')).toBe(true);
    expect(supportedKey('中')).toBe(false);
    expect(supportedKey('Meta+Shift+Alt+a')).toBe(false);
  });
});
