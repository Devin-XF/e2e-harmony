import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ConfigurationError, isE2EError } from '@e2e-dev/core/engine';
import { resolveLink, validateHarmonyApp } from '../../src/app.ts';

const bundle = () => readFileSync(new URL('../fixtures/bundle.json', import.meta.url), 'utf8');

describe('validateHarmonyApp', () => {
  it('needs a bundle id or a package', () => {
    expect(() => validateHarmonyApp({}, {})).toThrow(/app.bundleId or app.appPath/);
  });

  it('binds the app identity to the bundle id', () => {
    expect(validateHarmonyApp({ bundleId: 'com.example.app' }, {})).toEqual({ appIdentity: 'com.example.app' });
  });

  it('refuses a url, a file app, and permissions, each with its reason', () => {
    expect(() => validateHarmonyApp({ bundleId: 'com.example.app', url: 'https://example.com' }, {})).toThrow(/drives an installed app/);
    expect(() => validateHarmonyApp({ bundleId: 'com.example.app' }, { fileApp: true })).toThrow(/drives an installed app/);
    expect(() => validateHarmonyApp({ bundleId: 'com.example.app', permissions: 'all' }, {})).toThrow(/HarmonyOS asks the user/);
  });

  it('refuses a package that is not a .hap or .app', () => {
    expect(() => validateHarmonyApp({ bundleId: 'com.example.app', appPath: 'build/app.apk' }, {})).toThrow(/\.hap or \.app/);
  });

  it('refuses an unknown key and an empty field', () => {
    expect(() => validateHarmonyApp({ bundleId: 'com.example.app', bundle: 'x' }, {})).toThrow(/unknown key/);
    expect(() => validateHarmonyApp({ bundleId: ' ' }, {})).toThrow(/non-empty string/);
  });

  it('takes want parameters as an object of strings, numbers, and booleans', () => {
    expect(() => validateHarmonyApp({ bundleId: 'com.example.app', launchArguments: ['--x'] }, {})).toThrow(/object/);
    expect(() => validateHarmonyApp({ bundleId: 'com.example.app', launchArguments: { n: Number.NaN } }, {})).toThrow(/app.launchArguments.n/);
    expect(validateHarmonyApp({ bundleId: 'com.example.app', launchArguments: { page: 'detail', id: 42, fresh: true } }, {})).toEqual({ appIdentity: 'com.example.app' });
  });

  it('reports a failure as a configuration error', () => {
    let caught: unknown;
    try {
      validateHarmonyApp({ bundleId: '' }, {});
    } catch (error) {
      caught = error;
    }
    expect(isE2EError(caught) && caught.category === 'configuration').toBe(true);
    expect(caught).toBeInstanceOf(ConfigurationError);
    void bundle;
  });
});

describe('resolveLink', () => {
  it('resolves a path against the link base', () => {
    expect(resolveLink('/pages/Detail', 'myapp://open')).toBe('myapp://open/pages/Detail');
    expect(resolveLink('', 'myapp://open/home')).toBe('myapp://open/home');
    expect(resolveLink('/inbox?id=7', 'myapp://open')).toBe('myapp://open/inbox?id=7');
  });

  it('passes an absolute link on the same scheme and refuses another', () => {
    expect(resolveLink('myapp://open/pages/Detail', 'myapp://open')).toBe('myapp://open/pages/Detail');
    expect(() => resolveLink('https://example.com', 'myapp://open')).toThrow(/POLICY_DENIED|not a link into the app/);
    expect(() => resolveLink('https://example.com', undefined)).toThrow(ConfigurationError);
  });

  it('needs a link base for a path', () => {
    let caught: unknown;
    try {
      resolveLink('/pages/Detail', undefined);
    } catch (error) {
      caught = error;
    }
    expect(isE2EError(caught) && caught.code === 'APP_URL_REQUIRED').toBe(true);
  });
});
