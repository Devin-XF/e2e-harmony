/**
 * The HarmonyOS engine for e2e: a device body built with the public
 * `defineEngine`, validated by the same rules and graded by the same
 * capabilities as any other engine. Core imports nothing from here; this
 * package imports the contract from `@e2e-dev/core/engine` and adds its
 * members to `context` the way the mobile engine adds its own.
 */

import { createRequire } from 'node:module';
import {
  ConfigurationError,
  defineEngine,
  EngineError,
  rejectUnknownOptions,
  revocableHandle,
  type Engine,
  type EngineSessionHandle,
} from '@e2e-dev/core/engine';
import { validateHarmonyApp } from './app.ts';
import type { AppOpenOptions } from './surface.ts';
import type { HarmonyExtension } from './fixtures.ts';
import { resolveOptions, type HarmonyOptions, type ResolvedHarmonyOptions } from './options.ts';
import { ACTIONS, HarmonySurface, POINTER_ACTIONS } from './surface.ts';
import { HdcClient, type HdcConnection, type HdcTarget } from './hdc.ts';

/** One HarmonyOS context: its operations fail with `INVALID_STATE` after disposal. */
export type HarmonyHandle = EngineSessionHandle<HarmonyExtension>;

/**
 * The handle `harmony()` returns. Declared here so a config's inferred type
 * names this package: a project sees `@e2e-dev/core` only through its
 * dependencies, and TypeScript cannot write that path in a declaration.
 */
export interface HarmonyEngine<Platform extends string = string> extends Engine<HdcTarget, Platform, HarmonyExtension> {}

/**
 * Drives one installed app on a HarmonyOS device or emulator through `hdc`.
 * The platform is `harmonyos`. With several devices connected, each worker
 * drives one of them; `device` or the target's `app.deviceId` names the one.
 */
export function harmony(options: HarmonyOptions = {}): HarmonyEngine<'harmonyos'> {
  const resolved = resolveOptions(options);
  return defineHarmony(resolved, (target) => new HdcClient({ bin: resolved.hdc, target }));
}

/** `harmony()` over options already resolved and a given way to reach `hdc`; tests pass a scripted one. */
export function defineHarmony(resolved: ResolvedHarmonyOptions, connect: (target: string | undefined) => HdcConnection): HarmonyEngine<'harmonyos'> {
  return defineEngine<HdcTarget, 'harmonyos', HarmonyExtension>({
    name: 'harmony',
    version: ownVersion(),
    platform: 'harmonyos',
    validate: (app, validateOptions) => validateHarmonyApp(app, validateOptions),
    // What a replay sees: the node cap. The device itself is left out, so a recording made on one replays on another.
    replayProfile: () => ({ maxNodes: resolved.maxNodes }),
    doctor: async (doctorOptions) => new HarmonySurface(resolved, connect).doctor(doctorOptions),
    async provision({ demand, reservedResources, signal, targetName }) {
      const client = connect(resolved.device);
      // A missing hdc should fail preflight before any app starts.
      await client.version({ signal });
      let targets = await client.listTargets({ signal });
      if (resolved.device !== undefined) {
        if (!targets.some((target) => target.key === resolved.device)) {
          throw new EngineError('APP_UNREACHABLE', `device ${resolved.device} is not connected; hdc list targets names ${targets.map((target) => target.key).join(', ') || 'no device'}`, { retryable: false });
        }
        targets = targets.filter((target) => target.key === resolved.device);
      }
      if (demand > 0 && targets.length === 0) {
        throw new EngineError('APP_UNREACHABLE', 'no HarmonyOS device or emulator is connected: plug one in and enable USB debugging, or start an emulator', { retryable: false });
      }
      // A device drives one runtime at a time: one already held by another target of this engine is not offered again.
      const taken = reservedResources ?? [];
      const free = targets.filter((target) => !taken.includes(target.key));
      if (demand > 0 && free.length === 0) {
        throw new ConfigurationError(
          'UNSUPPORTED_CAPABILITY',
          `every connected HarmonyOS device (${targets.map((target) => target.key).join(', ')}) already serves another target of the harmony engine, and one device drives one target at a time. Run the targets one after the other with e2e run --target <name>, or connect a device for each`,
        );
      }
      const resources = free.slice(0, Math.max(0, demand));
      void targetName;
      return { resources, reservedResources: resources.map((target) => target.key) };
    },
    start: async (startOptions) => {
      const surface = new HarmonySurface(resolved, connect);
      try {
        await surface.start({ ...startOptions, target: startOptions.resource?.key });
      } catch (cause) {
        // A failed start leaves no runtime for core to dispose.
        await surface.dispose(startOptions.signal, 5000).catch(() => undefined);
        throw cause;
      }
      // Block new opens before teardown starts stopping the app.
      let disposed = false;
      return {
        launch: async (openOptions) => {
          rejectUnknownOptions('harmony launch', openOptions.overrides, []);
          if (disposed) throw new EngineError('INVALID_STATE', 'cannot open a context on a disposed HarmonyOS runtime', { retryable: false });
          // Before the surface is taken: a cancelled open leaves it free for the next context.
          if (openOptions.signal.aborted) throw new EngineError('CANCELLED', 'opening the HarmonyOS handle was cancelled', { retryable: false });
          surface.open({ traced: openOptions.traced === true, ...(openOptions.onEvent === undefined ? {} : { onEvent: openOptions.onEvent }) });
          return openHandle(surface);
        },
        dispose: ({ signal, timeoutMs }) => {
          disposed = true;
          return surface.dispose(signal, timeoutMs ?? 10_000);
        },
      };
    },
  });
}

/** A disposed handle must never reach the app that the next context opens on the same device. */
function openHandle(surface: HarmonySurface): HarmonyHandle {
  const held = revocableHandle(surface, ({ signal, timeoutMs }) => surface.close(signal, timeoutMs ?? 10_000), 'harmony context');
  return {
    observe: async (options, call) => held.value.observe(options, call),
    locate: async (expression, call) => held.value.locate(expression, call),
    perform: async (ref, action, call) => held.value.perform(ref, action, call),
    actions: { kinds: ACTIONS },
    performAt: async (point, action, call) => held.value.performAt(point, action, call),
    pointerActions: { kinds: POINTER_ACTIONS },
    measureViewportIntersection: async (ref, call) => held.value.measureViewportIntersection(ref, call),
    info: async () => held.value.info(),
    navigate: async (options, call) => held.value.navigate(options, call),
    back: async (call) => held.value.back(call),
    async openApp(given, call) {
      const options = (given ?? {}) as AppOpenOptions;
      rejectUnknownOptions('app.open', options, ['restart', 'launchArguments', 'uri']);
      await held.value.openApp(options, call);
    },
    closeApp: async (call) => held.value.closeApp(call.signal, call.timeoutMs),
    reset: async (call) => held.value.reset(call),
    // Keystrokes into whatever has focus on the device.
    keyboard: {
      type: async ({ text, replace }, call) => held.value.typeText(text, replace === true, call),
      press: async ({ key, modifiers }, call) => held.value.pressKey(key, modifiers, call),
      dismiss: async (call) => held.value.dismissKeyboard(call),
    },
    artifacts: {
      screenshot: async (options, call) => held.value.screenshot(options, call),
      // Declared only where a recording can be encoded, as a handle that declares one must record.
      ...(surface.canRecord
        ? {
            startVideo: async (call: { signal: AbortSignal; timeoutMs: number; origin: 'test' | 'agent' }) => held.value.startVideo(call),
            stopVideo: async (call: { signal: AbortSignal; timeoutMs: number; origin: 'test' | 'agent' }) => held.value.stopVideo(call),
          }
        : {}),
    },
    // The app's hilog lines, and the uncaught errors among them.
    logs: true,
    errors: true,
    extend: (step) => ({
      metadata: {
        get device() {
          return held.current?.info().device ?? 'unknown';
        },
        get os() {
          return held.current?.info().os ?? 'unknown';
        },
        get bundleName() {
          return held.current?.info().bundleName ?? 'unknown';
        },
        get hdc() {
          return held.current?.info().hdc ?? 'unknown';
        },
      },
      app: {
        install: step({ name: 'app.install', timeout: 'lifecycle' }, async (call, local?: string) => {
          await held.value.install(local, call);
        }),
        shell: step({ name: 'app.shell', label: (command: string) => command }, (call, command: string) => held.value.shell(command, call)),
      },
      keyboard: (core, keyboardStep) => ({
        ...core,
        isShown: keyboardStep({ name: 'screen.keyboard.isShown' }, (call) => held.value.keyboardShown(call)),
        dismiss: keyboardStep({ name: 'screen.keyboard.dismiss' }, (call) => held.value.dismissKeyboard(call)),
      }),
    }),
    dispose: (options) => held.dispose(options),
  };
}

/** This package's published version, read through require resolution. */
function ownVersion(): string {
  try {
    return (createRequire(import.meta.url)('../package.json') as { version: string }).version;
  } catch {
    return 'unknown';
  }
}
