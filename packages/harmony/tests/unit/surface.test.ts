import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EngineError } from '@e2e-dev/core/engine';
import { HarmonySurface, type LogStream } from '../../src/surface.ts';
import { resolveOptions } from '../../src/options.ts';
import { FakeHdc, fixture } from '../helpers/fake-hdc.ts';

const BUNDLE = 'com.example.uitest_project';
const signal = new AbortController().signal;
const call = { signal, timeoutMs: 5000, origin: 'test' as const };

/** A log stream that records nothing: a unit test never spawns hdc for it. */
const silentLogs = (): LogStream => ({ start: () => undefined, stop: async () => undefined });

/** A surface over a scripted device, started but not yet open. */
async function started(fake: FakeHdc, app: Record<string, unknown> = { bundleId: BUNDLE }) {
  fake.bundles = { ...fake.bundles, [BUNDLE]: fixture('bundle') };
  fake.pids = { ...fake.pids, [BUNDLE]: '4242' };
  const surface = new HarmonySurface(resolveOptions({ keepAwake: false }), () => fake, silentLogs, () => undefined);
  await surface.start({ app: { declared: app }, projectRoot: process.cwd(), signal, onEvent: () => undefined });
  surface.open({ traced: false });
  return surface;
}

describe('HarmonySurface.start', () => {
  it('reads the device and refuses an app that is not installed', async () => {
    const fake = new FakeHdc();
    const surface = new HarmonySurface(resolveOptions({ keepAwake: false }), () => fake, silentLogs, () => undefined);
    await expect(surface.start({ app: { declared: { bundleId: 'com.example.missing' } }, projectRoot: process.cwd(), signal, onEvent: () => undefined })).rejects.toThrow(/not installed/);
  });

  it('needs a device to be named when several are connected', async () => {
    const fake = new FakeHdc();
    fake.targets = [
      { key: 'DEVICE1', transport: 'USB', address: 'localhost' },
      { key: 'DEVICE2', transport: 'USB', address: 'localhost' },
    ];
    const surface = new HarmonySurface(resolveOptions({ keepAwake: false }), () => fake, silentLogs, () => undefined);
    await expect(surface.start({ app: { declared: { bundleId: BUNDLE } }, projectRoot: process.cwd(), signal, onEvent: () => undefined })).rejects.toThrow(/2 HarmonyOS devices/);
    expect(fake.lines().some((line) => line === 'list targets -v')).toBe(true);
  });

  it('installs the package a target names before the first launch', async () => {
    const fake = new FakeHdc();
    fake.bundles = { [BUNDLE]: fixture('bundle') };
    fake.pids = { [BUNDLE]: '4242' };
    fake.dumps = [fixture('mail-home')];
    const surface = new HarmonySurface(resolveOptions({ keepAwake: false }), () => fake, silentLogs, () => undefined);
    const local = fileURLToPath(new URL('../fixtures/bundle.json', import.meta.url));
    await surface.start({ app: { declared: { bundleId: BUNDLE, appPath: local } }, projectRoot: process.cwd(), signal, onEvent: () => undefined });
    expect(fake.lines().some((line) => line.startsWith('file send'))).toBe(true);
    expect(fake.lines().some((line) => line.startsWith("'bm' 'install' '-p'"))).toBe(true);
  });
});

describe('HarmonySurface doctor', () => {
  it('reports hdc, the device, and whether the app is installed', async () => {
    const fake = new FakeHdc();
    fake.bundles = { [BUNDLE]: fixture('bundle') };
    const surface = new HarmonySurface(resolveOptions({ keepAwake: false }), () => fake, silentLogs, () => undefined);
    const checks = await surface.doctor({ app: { declared: { bundleId: BUNDLE } }, projectRoot: process.cwd(), signal });
    expect(checks.map((check) => `${check.id}:${check.status}`)).toEqual(['hdc:pass', 'device:pass', 'app-installed:pass']);
    fake.bundles = {};
    const missing = await surface.doctor({ app: { declared: { bundleId: BUNDLE } }, projectRoot: process.cwd(), signal });
    expect(missing.at(-1)).toMatchObject({ id: 'app-installed', status: 'fail' });
  });

  it('fails when hdc is missing', async () => {
    const fake = new FakeHdc();
    fake.failure = new Error('spawn hdc ENOENT');
    const surface = new HarmonySurface(resolveOptions({ keepAwake: false }), () => fake, silentLogs, () => undefined);
    const checks = await surface.doctor({ app: { declared: { bundleId: BUNDLE } }, projectRoot: process.cwd(), signal });
    expect(checks).toEqual([{ id: 'hdc', status: 'fail', message: 'spawn hdc ENOENT' }]);
  });
});

describe('HarmonySurface on a device', () => {
  it('launches the entry ability, waits for its window, and reads the screen', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-home')];
    const surface = await started(fake);
    await surface.openApp({}, call);
    expect(fake.lines().some((line) => line === "'aa' 'start' '-b' 'com.example.uitest_project' '-a' 'EntryAbility' '-m' 'entry'")).toBe(true);
    const snapshot = await surface.observe({}, call);
    expect(snapshot.location).toBe(`${BUNDLE}/pages/Index`);
    expect(snapshot.viewport).toEqual({ width: 345.6, height: 801.28 });
    expect(snapshot.keyboardVisible).toBe(false);
    expect(snapshot.root.children).toHaveLength(1);
    expect(snapshot.pixels).toBeUndefined();
  });

  it('restarts a running app on request', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-home')];
    const surface = await started(fake);
    await surface.openApp({ restart: true }, call);
    expect(fake.lines().filter((line) => line === "'aa' 'force-stop' 'com.example.uitest_project'")).toHaveLength(1);
    await expect(surface.openApp({ restart: true, extra: true }, call)).rejects.toThrow(/extra/);
  });

  it('refuses a locked device', async () => {
    const fake = new FakeHdc();
    fake.locked = true;
    fake.dumps = [fixture('lock-screen')];
    const surface = await started(fake);
    let caught: unknown;
    try {
      await surface.openApp({}, call);
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof EngineError && caught.code === 'APP_UNREACHABLE').toBe(true);
    expect(fake.inputs().some((line) => line.startsWith("'uinput' '-T' '-m'"))).toBe(true);
  });

  it('fails a read while the app is closed', async () => {
    const surface = await started(new FakeHdc());
    await expect(surface.observe({}, call)).rejects.toThrow(/not open/);
  });

  it('taps a node at the center of what shows of it', async () => {
    const fake = new FakeHdc();
    // One read answers both the locator and the action that follows it: nothing was sent to the device in between.
    fake.dumps = [fixture('mail-home')];
    const surface = await started(fake);
    await surface.openApp({}, call);
    const [compose] = await surface.locate({ kind: 'query', query: { kind: 'testId', value: { kind: 'string', value: 'composeButton', exact: true } } }, call);
    await surface.perform(compose!.ref, { kind: 'tap' }, call);
    // The button's box is [881,172][1019,310] in pixels: the tap lands on its center.
    expect(fake.inputs()).toContain("'uitest' 'uiInput' 'click' '950' '241'");
  });

  it('taps again at a stale ref only after resolving it again', async () => {
    const fake = new FakeHdc();
    // The wait for the window reads the home page, and the locate reuses that read; the action reads again after the input.
    fake.dumps = [fixture('mail-home'), fixture('mail-compose')];
    const surface = await started(fake);
    await surface.openApp({}, call);
    const [compose] = await surface.locate({ kind: 'query', query: { kind: 'testId', value: { kind: 'string', value: 'composeButton', exact: true } } }, call);
    // An input to the device makes the read before it stale: the action reads again and finds the button gone.
    await surface.back(call);
    let caught: unknown;
    try {
      await surface.perform(compose!.ref, { kind: 'tap' }, call);
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof EngineError && caught.code === 'NODE_STALE' && caught.retryable).toBe(true);
    // Only the Back key went to the device: the tap itself was never sent.
    expect(fake.inputs()).toEqual(["'uitest' 'uiInput' 'keyEvent' '2'"]);
  });

  it('fills a field by selecting its text and typing over it', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-compose'), fixture('mail-compose')];
    const surface = await started(fake);
    await surface.openApp({}, call);
    const [to] = await surface.locate({ kind: 'query', query: { kind: 'testId', value: { kind: 'string', value: 'composeToInput', exact: true } } }, call);
    await surface.perform(to!.ref, { kind: 'fill', value: "it's Lena <lena@example.com>", sensitive: false }, call);
    expect(fake.inputs()).toEqual(["'uitest' 'uiInput' 'click' '559' '402'", "'uitest' 'uiInput' 'keyEvent' '2072' '2017'", "'uitest' 'uiInput' 'text' 'it'\"'\"'s Lena <lena@example.com>'"]);
  });

  it('refuses to fill a node that is not a text field', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-home'), fixture('mail-home')];
    const surface = await started(fake);
    await surface.openApp({}, call);
    const [compose] = await surface.locate({ kind: 'query', query: { kind: 'testId', value: { kind: 'string', value: 'composeButton', exact: true } } }, call);
    await expect(surface.perform(compose!.ref, { kind: 'fill', value: 'x', sensitive: false }, call)).rejects.toThrow(/needs a text field/);
  });

  it('refuses an action a device cannot take', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-home'), fixture('mail-home')];
    const surface = await started(fake);
    await surface.openApp({}, call);
    const [compose] = await surface.locate({ kind: 'query', query: { kind: 'testId', value: { kind: 'string', value: 'composeButton', exact: true } } }, call);
    await expect(surface.perform(compose!.ref, { kind: 'hover' }, call)).rejects.toThrow(/cannot hover/);
  });

  it('goes back and dismisses the keyboard with the device keys', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-home'), fixture('mail-home')];
    const surface = await started(fake);
    await surface.openApp({}, call);
    await surface.back(call);
    await surface.dismissKeyboard(call);
    expect(fake.inputs()).toEqual(["'uitest' 'uiInput' 'keyEvent' '2'"]);
  });

  it('opens a link against the link base', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-home')];
    const surface = await started(fake, { bundleId: BUNDLE, linkBase: 'myapp://open' });
    await surface.openApp({}, call);
    await surface.navigate({ url: '/pages/Detail?id=7' }, call);
    expect(fake.lines().some((line) => line.endsWith("'-U' 'myapp://open/pages/Detail?id=7'"))).toBe(true);
    const plain = await started(new FakeHdc());
    await expect(plain.navigate({ url: '/pages/Detail' }, call)).rejects.toThrow(/app.linkBase/);
  });

  it('clears the app data and leaves the app closed', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-home')];
    const surface = await started(fake);
    await surface.openApp({}, call);
    await surface.reset(call);
    expect(fake.lines()).toContain("'bm' 'clean' '-n' 'com.example.uitest_project' '-d'");
    expect(fake.lines()).toContain("'bm' 'clean' '-n' 'com.example.uitest_project' '-c'");
    await expect(surface.observe({}, call)).rejects.toThrow(/not open/);
  });

  it('reports an app in the background, and one that crashed', async () => {
    const running = new FakeHdc();
    running.dumps = [fixture('mail-home')];
    const surface = await started(running);
    await surface.openApp({}, call);
    running.dumps = [fixture('settings-home')];
    let caught: unknown;
    try {
      await surface.observe({}, call);
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof EngineError && caught.code === 'INVALID_STATE').toBe(true);
    running.pids = {};
    caught = undefined;
    try {
      await surface.observe({}, call);
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof EngineError && caught.code === 'APP_UNREACHABLE').toBe(true);
  });

  it('shows a dialog the system put over the screen, so a test can dismiss it', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('system-dialog')];
    const surface = await started(fake);
    await surface.openApp({ restart: true }, { ...call, timeoutMs: 4000 }).catch(() => undefined);
    fake.dumps = [fixture('system-dialog')];
    const read = await surface.read(call);
    expect(read.windows).toEqual([]);
    expect(read.systemDialogs).toHaveLength(1);
    const [dialog] = await surface.locate({ kind: 'query', query: { kind: 'role', value: { kind: 'string', value: 'dialog', exact: true } } }, call);
    expect(dialog?.name).toBe('USB 连接方式');
    expect(await surface.locate({ kind: 'query', query: { kind: 'role', value: { kind: 'string', value: 'dialog', exact: true } } }, call)).toHaveLength(1);
    const [ok] = await surface.locate({ kind: 'query', query: { kind: 'role', value: { kind: 'string', value: 'button', exact: true }, name: { kind: 'string', value: '确定', exact: true } } }, call);
    expect(ok?.role).toBe('button');
  });

  it('says which system dialog kept the app from showing a window', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('system-dialog')];
    const surface = await started(fake);
    let caught: unknown;
    try {
      await surface.openApp({ restart: true }, { ...call, timeoutMs: 1500 });
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof EngineError && caught.code === 'APP_UNREACHABLE').toBe(true);
    expect((caught as Error).message).toContain('the system dialog "USB 连接方式" covers the screen');
  });

  it('acts on a control inside a web page, which keeps its identity across reads', async () => {
    const fake = new FakeHdc();
    const bundle = 'com.example.e2enotes';
    fake.bundles = { ...fake.bundles, [bundle]: fixture('bundle') };
    fake.pids = { ...fake.pids, [bundle]: '4242' };
    fake.dumps = [fixture('notes-web')];
    const surface = new HarmonySurface(resolveOptions({ keepAwake: false }), () => fake, silentLogs, () => undefined);
    await surface.start({ app: { declared: { bundleId: bundle } }, projectRoot: process.cwd(), signal, onEvent: () => undefined });
    surface.open({ traced: false });
    await surface.openApp({}, call);
    const [signIn] = await surface.locate({ kind: 'query', query: { kind: 'role', value: { kind: 'string', value: 'button', exact: true }, name: { kind: 'string', value: 'Sign in', exact: true } } }, call);
    expect(signIn?.role).toBe('button');
    await surface.perform(signIn!.ref, { kind: 'tap' }, call);
    // The page's button is [100,978][431,1139] in pixels: the tap lands on its center.
    expect(fake.inputs()).toContain("'uitest' 'uiInput' 'click' '266' '1059'");
  });

  it('records a video with the screen recorder of the device, from the moment the app opens', async () => {
    const fake = new FakeHdc();
    // The recorder's capsule is in every dump once it records, and the library files the recording under the name the engine gave it.
    fake.dumps = [fixture('mail-home')];
    fake.answers = [
      { match: /mediatool query e2e_\d+\.mp4 -u$/, answer: 'find 1 result\nuri\n"file://media/Photo/1/VID_1/e2e_1.mp4"' },
      { match: /^mediatool /, answer: '' },
      { match: /^ls -la /, answer: '-rw-rw---- 1 shell shell 1024 2026-12-18 10:00 x' },
      { match: /screenrecorder/, answer: 'start ability successfully' },
    ];
    const surface = await started(fake);
    // Asked for before the app opened, the recording waits: the device may be locked until then.
    await surface.startVideo({ ...call, timeoutMs: 5000 });
    expect(fake.lines().some((line) => line.includes('screenrecorder'))).toBe(false);
    await surface.openApp({}, call);
    expect(fake.lines().filter((line) => line.includes('CustomizedFileName'))).toHaveLength(1);
    fake.file = new Uint8Array([1, 2, 3]);
    const videos = await surface.stopVideo({ ...call, timeoutMs: 5000 });
    expect(videos).toHaveLength(1);
    expect(videos[0]?.data.type).toBe('video/mp4');
    // The same call stopped it, and the library's copy was deleted after it was read.
    expect(fake.lines().filter((line) => line.includes('CustomizedFileName'))).toHaveLength(2);
    expect(fake.lines().some((line) => line.startsWith('mediatool delete file://media/Photo/1/VID_1/e2e_1.mp4'))).toBe(true);
    // A recording that never started is no segment.
    expect(await surface.stopVideo({ ...call, timeoutMs: 5000 })).toEqual([]);
  });

  it('takes a point in logical pixels to the display', async () => {
    const fake = new FakeHdc();
    fake.dumps = [fixture('mail-home')];
    const surface = await started(fake);
    await surface.openApp({}, call);
    await surface.performAt({ x: 100, y: 200 }, { kind: 'tap' }, call);
    expect(fake.inputs()).toEqual(["'uitest' 'uiInput' 'click' '313' '625'"]);
  });

  it('keeps the device awake for a session and restores it after', async () => {
    const fake = new FakeHdc();
    fake.bundles = { [BUNDLE]: fixture('bundle') };
    fake.pids = { [BUNDLE]: '4242' };
    fake.dumps = [fixture('mail-home')];
    const surface = new HarmonySurface(resolveOptions({ keepAwake: true }), () => fake, silentLogs, () => undefined);
    await surface.start({ app: { declared: { bundleId: BUNDLE } }, projectRoot: process.cwd(), signal, onEvent: () => undefined });
    surface.open({ traced: false });
    await surface.openApp({}, call);
    expect(fake.lines().some((line) => line.startsWith("'power-shell' 'timeout' '-o'"))).toBe(true);
    await surface.close(signal, 5000);
    expect(fake.lines().some((line) => line === "'power-shell' 'timeout' '-r'")).toBe(true);
  });
});

