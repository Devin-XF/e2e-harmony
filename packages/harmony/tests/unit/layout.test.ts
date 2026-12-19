import { describe, expect, it } from 'vitest';
import { bounds, keyboardWindows, parseLayout, showsLockScreen, windowBundle, windowRoot, windowsOf } from '../../src/layout.ts';
import { fixture } from '../helpers/fake-hdc.ts';

describe('parseLayout', () => {
  it('reads the display and every window of a dump', () => {
    const layout = parseLayout(fixture('mail-home'))!;
    expect(layout.display).toEqual({ x: 0, y: 0, width: 1080, height: 2504 });
    const bundles = layout.windows.map((window) => windowBundle(window));
    expect(bundles).toContain('com.example.uitest_project');
    expect(bundles).toContain('com.ohos.sceneboard');
    expect(layout.every.length).toBeGreaterThan(100);
  });

  it('answers undefined for text that is not a dump', () => {
    expect(parseLayout('nope')).toBeUndefined();
    expect(parseLayout('[]')).toBeUndefined();
    expect(parseLayout('{"attributes":null,"children":[]}')).toBeUndefined();
  });

  it('reads a box and refuses one that is not written as the tool writes it', () => {
    expect(bounds({ bounds: '[213,350][1020,494]' })).toEqual({ x: 213, y: 350, width: 807, height: 144 });
    expect(bounds({ bounds: '[0,0][-5,10]' })).toEqual({ x: 0, y: 0, width: -5, height: 10 });
    expect(bounds({ bounds: '' })).toBeUndefined();
    expect(bounds({})).toBeUndefined();
  });
});

describe('the windows of a dump', () => {
  it('names the app window by its bundle and its root', () => {
    const layout = parseLayout(fixture('settings-home'))!;
    const [settings] = windowsOf(layout, 'com.huawei.hmos.settings');
    expect(settings).toBeDefined();
    expect(windowRoot(settings!).attributes['pagePath']).toBe('pages/home/SettingsHome');
    expect(windowBundle(settings!)).toBe('com.huawei.hmos.settings');
    // A system window's entry is its own root, one level above its content.
    const status = layout.windows.find((window) => windowBundle(window) === 'com.ohos.sceneboard')!;
    expect(windowRoot(status)).toBe(status);
  });

  it('tells the soft keyboard and the lock screen', () => {
    const keyboard = parseLayout(fixture('mail-compose-keyboard'))!;
    const plain = parseLayout(fixture('mail-compose'))!;
    expect(keyboardWindows(keyboard).length).toBeGreaterThan(0);
    expect(keyboardWindows(plain)).toEqual([]);
    expect(showsLockScreen(parseLayout(fixture('lock-screen'))!)).toBe(true);
    expect(showsLockScreen(plain)).toBe(false);
  });
});
