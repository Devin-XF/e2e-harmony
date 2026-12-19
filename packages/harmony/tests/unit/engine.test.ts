import { describe, expect, it } from 'vitest';
import { EngineError } from '@e2e-dev/core/engine';
import { defineHarmony } from '../../src/engine.ts';
import { resolveOptions } from '../../src/options.ts';
import { FakeHdc, fixture } from '../helpers/fake-hdc.ts';

const signal = new AbortController().signal;
const BUNDLE = 'com.example.uitest_project';
const notice = () => undefined;

/** The engine over a scripted device. */
function engine(fake: FakeHdc) {
  fake.bundles = { ...fake.bundles, [BUNDLE]: fixture('bundle') };
  fake.pids = { ...fake.pids, [BUNDLE]: '4242' };
  return defineHarmony(resolveOptions({ keepAwake: false }), (target) => fake.forTarget(target ?? undefined));
}

describe('the harmony engine', () => {
  it('declares its name, version, and platform', () => {
    const harmony = engine(new FakeHdc());
    expect(harmony.name).toBe('harmony');
    expect(harmony.platform).toBe('harmonyos');
    expect(harmony.version).toMatch(/^\d+\.\d+\.\d+$/u);
  });

  it('validates the app of a target and replays with its node cap', () => {
    const harmony = engine(new FakeHdc());
    expect(() => harmony.validate!({ url: 'https://example.com' }, {})).toThrow(/app.bundleId/);
    expect(harmony.validate!({ bundleId: BUNDLE }, {})).toEqual({ appIdentity: BUNDLE });
    expect(harmony.replayProfile!()).toEqual({ maxNodes: 2500 });
  });

  it('offers each connected device to one runtime, and names the one asked for', async () => {
    const many = new FakeHdc();
    many.targets = [
      { key: 'DEVICE1', transport: 'USB', address: 'localhost' },
      { key: 'DEVICE2', transport: 'USB', address: 'localhost' },
    ];
    const provisioned = await engine(many).provision!({ demand: 4, signal, runId: 'r', targetName: 't', app: { declared: {} }, projectRoot: '.', headed: false, onEvent: notice });
    expect(provisioned.resources).toEqual([
      { key: 'DEVICE1', transport: 'USB', address: 'localhost' },
      { key: 'DEVICE2', transport: 'USB', address: 'localhost' },
    ]);
    expect(provisioned.reservedResources).toEqual(['DEVICE1', 'DEVICE2']);
    const one = await engine(many).provision!({ demand: 1, reservedResources: ['DEVICE1'], signal, runId: 'r', targetName: 't', app: { declared: {} }, projectRoot: '.', headed: false, onEvent: notice });
    expect(one.resources).toEqual([{ key: 'DEVICE2', transport: 'USB', address: 'localhost' }]);
  });

  it('refuses a device that is not connected and a run with none', async () => {
    const missing = new FakeHdc();
    await expect(
      defineHarmony(resolveOptions({ device: 'NOPE', keepAwake: false }), (target) => missing.forTarget(target)).provision!({ demand: 1, signal, runId: 'r', targetName: 't', app: { declared: {} }, projectRoot: '.', headed: false, onEvent: notice }),
    ).rejects.toThrow(/NOPE is not connected/);
    const none = new FakeHdc();
    none.targets = [];
    await expect(engine(none).provision!({ demand: 1, signal, runId: 'r', targetName: 't', app: { declared: {} }, projectRoot: '.', headed: false, onEvent: notice })).rejects.toThrow(/no HarmonyOS device/);
  });

  it('opens one handle on a runtime, with every capability the device has', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-home')];
    const harmony = engine(fake);
    const runtime = await harmony.start!({ app: { declared: { bundleId: BUNDLE } }, projectRoot: '.', signal, onEvent: notice, headed: false });
    const handle = await runtime.launch({ signal });
    expect(handle.actions?.kinds).toContain('fill');
    expect(handle.pointerActions?.kinds).toContain('swipeTo');
    expect(handle.logs).toBe(true);
    expect(handle.errors).toBe(true);
    expect(handle.screens).toBeUndefined();
    expect(await handle.info!({ signal, timeoutMs: 5000, origin: 'test' })).toMatchObject({ bundleName: BUNDLE, device: 'HUAWEI Mate X5' });
    await handle.openApp!({ restart: true }, { signal, timeoutMs: 5000, origin: 'test' });
    const extension = handle.extend!((() => async () => undefined) as never, {} as never);
    expect(extension.metadata).toMatchObject({ device: 'HUAWEI Mate X5', os: 'OpenHarmony-6.1.0.115 (API 23)' });
    // A second handle would drive the same screen.
    let caught: unknown;
    try {
      await runtime.launch({ signal });
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof EngineError && caught.code === 'UNSUPPORTED_CAPABILITY').toBe(true);
    await handle.dispose({ signal });
    await runtime.dispose({ signal });
    // A disposed runtime opens no handle again.
    await expect(runtime.launch({ signal })).rejects.toThrow(/disposed/);
  });
});
