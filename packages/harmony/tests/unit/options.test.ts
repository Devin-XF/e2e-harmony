import { describe, expect, it } from 'vitest';
import { ConfigurationError } from '@e2e-dev/core/engine';
import { resolveOptions } from '../../src/options.ts';

describe('resolveOptions', () => {
  it('applies the defaults', () => {
    const resolved = resolveOptions(undefined);
    expect(resolved).toMatchObject({ hdc: 'hdc', settleMs: 150, maxNodes: 2500, keepAwake: true, unlock: true, remoteDir: '/data/local/tmp' });
    expect(resolved.device).toBeUndefined();
  });

  it('reads hdc from HDC_PATH and takes an option over it', () => {
    const previous = process.env['HDC_PATH'];
    process.env['HDC_PATH'] = 'C:\\DevEco\\sdk\\toolchains\\hdc.exe';
    try {
      expect(resolveOptions({}).hdc).toBe('C:\\DevEco\\sdk\\toolchains\\hdc.exe');
      expect(resolveOptions({ hdc: 'other' }).hdc).toBe('other');
    expect(resolveOptions({}).video).toBe('system');
    expect(resolveOptions({ video: false, keepRecordings: true })).toMatchObject({ video: false, keepRecordings: true });
    } finally {
      if (previous === undefined) delete process.env['HDC_PATH'];
      else process.env['HDC_PATH'] = previous;
    }
  });

  it('refuses unknown keys, wrong types, and a null bag', () => {
    expect(() => resolveOptions({ hdcPath: 'x' } as never)).toThrow(/unknown key/);
    expect(() => resolveOptions(null as never)).toThrow(/must be an object/);
    expect(() => resolveOptions({ settle: -1 })).toThrow(/settle/);
    expect(() => resolveOptions({ settle: false })).not.toThrow();
    expect(() => resolveOptions({ maxNodes: 10 })).toThrow(/50 to 10000/);
    expect(() => resolveOptions({ keepAwake: 'yes' } as never)).toThrow(/boolean/);
    expect(() => resolveOptions({ unlock: 1 } as never)).toThrow(/boolean/);
    expect(() => resolveOptions({ remoteDir: 'data/local/tmp' })).toThrow(/absolute path/);
    expect(() => resolveOptions({ video: 'gif' } as never)).toThrow(/'system', 'frames', or false/);
    expect(() => resolveOptions({ keepRecordings: 'yes' } as never)).toThrow(/boolean/);
    expect(() => resolveOptions({ ffmpeg: '' })).toThrow(/ffmpeg/);
  });

  it('reports a failure as a configuration error', () => {
    expect(() => resolveOptions({ device: '' })).toThrow(ConfigurationError);
  });
});
