/**
 * One runtime drives one installed HarmonyOS app on one device through
 * `hdc`: it reads the screen with `uitest dumpLayout` and `uitest
 * screenCap`, and acts with `uitest uiInput` and `uinput`. A session owns
 * the app's process from `app.open()` to `app.close()`.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import {
  ConfigurationError,
  EngineError,
  OperationQueue,
  rejectUnknownOptions,
  SCROLL_STEP,
  resolveExpression,
  type EngineCall,
  type EngineDoctorCheck,
  type EngineDoctorOptions,
  type EngineEvent,
  type EngineObserveOptions,
  type EngineScreenshotOptions,
  type EngineSnapshot,
  type LocatorAction,
  type LocatorExpression,
  type LocatorActionKind,
  type NodeRef,
  type PointerAction,
  type PointerActionKind,
  type SemanticNode,
  type SwipeAction,
  type VideoFile,
  type ViewportIntersection,
  type ViewportPoint,
} from '@e2e-dev/core/engine';
import { CallBudget } from '@e2e-dev/core/engine';
import { harmonyApp, resolveLink, type HarmonyApp } from './app.ts';
import { Device, readBundle, readLocked, readPowerState, readDisplay, readInfo, readPid, type BundleInfo, type DeviceInfo, type Display, type LaunchRequest, type WantParameter } from './device.ts';
import { HdcClient, type HdcConnection, type HdcRunOptions, type HdcTarget } from './hdc.ts';
import { DeviceInput, LONG_PRESS_MS, sleep } from './input.ts';
import { center, hasArea, intersection, keyboardWindows, parseLayout, showsLockScreen, windowRect, type RawLayout, type RawNode, type Rect } from './layout.ts';
import { HilogStream } from './logs.ts';
import { ROOT_ID, isTextField, project, toPixels, viewportIntersection, type Projected, type NodeDetails } from './nodes.ts';
import { keyChord } from './keys.ts';
import { findFfmpeg, ScreenRecording, type Encoder } from './video.ts';
import { SystemRecorder } from './system-recorder.ts';
import { maskedPng } from './png.ts';
import type { ResolvedHarmonyOptions } from './options.ts';

/** The log stream of a session: what `HilogStream` does, behind the members the surface uses. */
export interface LogStream {
  start(onEvent: (event: EngineEvent) => void): void;
  stop(): Promise<void>;
}

/** What `perform` honors on a HarmonyOS device: touch and keys, with no pointer hovering and no file chooser. */
export const ACTIONS: readonly LocatorActionKind[] = [
  'tap',
  'doubleTap',
  'longPress',
  'multiTap',
  'fill',
  'clear',
  'press',
  'check',
  'uncheck',
  'focus',
  'blur',
  'scrollIntoView',
  'scrollTo',
  'selectOption',
  'dragTo',
  'swipe',
];

/** What `performAt` honors: touch at a point. */
export const POINTER_ACTIONS: readonly PointerActionKind[] = ['tap', 'doubleTap', 'longPress', 'dragTo', 'swipe', 'swipeTo'];

/** The codes of Ctrl+A, which selects a field's whole text, and of Backspace. */
const SELECT_ALL = [2072, 2017] as const;
const BACKSPACE = 2055;
/** The device's Back key: goes back one page, or hides the keyboard when one shows. */
const KEY_BACK = 2;

/** The gap between the wait for a window's own deadline and the call's, so the wait reports what covered the screen before the budget cuts it off. */
const WAIT_MARGIN_MS = 400;

/** How long a read of the screen answers the next one when nothing was sent to the device in between. */
const READ_REUSE_MS = 600;

/** The most drags one `scrollTo` or `scrollIntoView` sends. */
const MAX_SCROLL_STEPS = 30;

/** The gap between the taps of a multi-tap, in milliseconds. */
const MULTI_TAP_GAP_MS = 80;

/** One read of the screen: the dump and what it projected to. */
export interface Read {
  readonly layout: RawLayout;
  readonly projected: Projected;
  /** Whether the dump shows the soft keyboard. */
  readonly keyboardVisible: boolean;
  /** Whether the dump shows the lock screen. */
  readonly locked: boolean;
  /** The app's windows on screen, in z-order. */
  readonly windows: readonly RawNode[];
  /** The dialogs the system put over the screen. */
  readonly systemDialogs: readonly RawNode[];
}

/** What `start` hands the surface. */
export interface SurfaceStartOptions {
  readonly app: { readonly declared: Record<string, unknown> };
  readonly projectRoot: string;
  readonly signal: AbortSignal;
  readonly onEvent: (event: { readonly type: 'notice'; readonly message: string }) => void;
  /** The device provision reserved for this runtime, as `hdc list targets` names it. */
  readonly target?: string | undefined;
}

/** The handle open on this surface: it may report events of its own. */
interface OpenHandle {
  readonly traced: boolean;
  readonly onEvent?: (event: EngineEvent) => void;
}

/** What `app.open()` takes beside `restart`: the want parameters of this launch, replacing the target's. */
export interface AppOpenOptions {
  readonly restart?: boolean;
  readonly launchArguments?: Readonly<Record<string, WantParameter>>;
  readonly uri?: string;
}

/** The facts a handle reports: every one a string, as the trace page reads them. */
export interface HarmonyFacts {
  readonly [key: string]: string;
  readonly device: string;
  readonly os: string;
  readonly api: string;
  readonly bundleName: string;
  readonly hdc: string;
}

function notActionable(text: string): EngineError {
  return new EngineError('NOT_ACTIONABLE', text, { retryable: false });
}

function unsupported(text: string): EngineError {
  return new EngineError('UNSUPPORTED_CAPABILITY', text, { retryable: false });
}

function invalidState(text: string): EngineError {
  return new EngineError('INVALID_STATE', text, { retryable: false });
}

function unreachable(text: string): EngineError {
  return new EngineError('APP_UNREACHABLE', text, { retryable: false });
}

function stale(text: string): EngineError {
  return new EngineError('NODE_STALE', text, { retryable: true });
}

function failure(text: string, cause?: unknown): EngineError {
  return new EngineError('ENGINE_FAILURE', text, { retryable: false, ...(cause === undefined ? {} : { cause }) });
}

/** How one call's budget is spent: the deadline every read and input inside it shares. */
function budgetOf(call: EngineCall, label: string): CallBudget {
  return new CallBudget(call, label);
}

/** The box of a node in physical pixels from a fresh read, or `undefined`. */
function boxOf(node: SemanticNode, details: ReadonlyMap<SemanticNode, NodeDetails>): Rect | undefined {
  return details.get(node)?.px;
}

export class HarmonySurface {
  private hdc: HdcConnection | undefined;
  private device: Device | undefined;
  private deviceInfo: DeviceInfo | undefined;
  private bundleInfo: BundleInfo | undefined;
  private display: Display | undefined;
  private hdcVersion = 'unknown';
  private app: HarmonyApp = {};
  private projectRoot = process.cwd();
  /** The bundle under test: the target's `bundleId`, else the name of the package it installs. */
  private bundle = '';
  /** Whether the session launched the app and still owns it. */
  private opened = false;
  private pid: number | undefined;
  private hilog: LogStream | undefined;
  private handle: OpenHandle | undefined;
  private readonly queue = new OperationQueue();
  /** The id handed out for each node identity since the app launched. */
  private readonly ids = new Map<string, string>();
  /** The identity each handed-out id last named. */
  private readonly identities = new Map<string, string>();
  private sequence = 0;
  private remoteSequence = 0;
  private notice: (line: string) => void = () => undefined;
  private timeoutRestored = true;
  /** The ffmpeg that encodes a recording; `undefined` when the machine has none, which leaves video recording off. */
  private encoder: Encoder | undefined;
  private recording: ScreenRecording | undefined;
  private recorder: SystemRecorder | undefined;
  /** A recording asked for before the app opened: the system recorder starts once the device is unlocked and the app is on screen. */
  private videoPending = false;

  constructor(
    readonly options: ResolvedHarmonyOptions,
    private readonly connect: (target: string | undefined) => HdcConnection = (target) => new HdcClient({ bin: options.hdc, target }),
    private readonly openLogs: (pid: number, bundle: string) => LogStream = (pid, bundle) => new HilogStream(connect(undefined).bin, connect(undefined).target, pid, bundle),
    private readonly findEncoder: () => Encoder | undefined = () => findFfmpeg(this.options.ffmpeg),
  ) {}

  /** Whether this session records video: always with the device's own recorder, with `ffmpeg` for frame recordings. */
  get canRecord(): boolean {
    return this.options.video === 'system' || this.encoder !== undefined;
  }

  // --- lifecycle ---

  /**
   * Resolves the device, reads what it is, and installs the target's
   * package when it names one. Nothing is launched: the app opens with
   * `app.open()`.
   */
  async start(options: SurfaceStartOptions): Promise<void> {
    this.projectRoot = options.projectRoot;
    this.encoder = this.options.video === 'frames' ? this.findEncoder() : undefined;
    if (this.options.video === 'frames' && this.encoder === undefined) this.notice('no ffmpeg on this machine for frame recordings: set E2E_FFMPEG_PATH, or record with harmony({ video: \'system\' })');
    this.app = harmonyApp(options.app.declared as Parameters<typeof harmonyApp>[0]);
    this.notice = (message) => options.onEvent({ type: 'notice', message });
    const hdc = (this.hdc = this.connect(this.app.deviceId ?? this.options.device ?? options.target));
    this.hdcVersion = await hdc.version({ signal: options.signal });
    const targets = await hdc.listTargets({ signal: options.signal });
    if (hdc.target === undefined && targets.length > 1) {
      throw new ConfigurationError(
        'INVALID_CONFIG',
        `${targets.length} HarmonyOS devices are connected (${targets.map((target) => target.key).join(', ')}): say which one to drive with app.deviceId or harmony({ device })`,
      );
    }
    if (hdc.target !== undefined && targets.length > 0 && !targets.some((target) => target.key === hdc.target)) {
      throw unreachable(`device ${hdc.target} is not connected; hdc list targets names ${targets.map((target) => target.key).join(', ') || 'no device'}`);
    }
    this.deviceInfo = await readInfo(hdc, { signal: options.signal });
    this.display = await readDisplay(hdc, { signal: options.signal });
    const device = (this.device = new Device(hdc, this.deviceInfo));
    if (this.app.appPath !== undefined) {
      const local = path.resolve(this.projectRoot, this.app.appPath);
      if (!existsSync(local)) throw failure(`app.appPath ${local} does not exist; build the app or fix the path`);
      await device.install(local, this.app.bundleId ?? '', { signal: options.signal });
      this.notice(`installed ${path.basename(local)} on ${this.deviceInfo.model}`);
    }
    if (this.app.bundleId === undefined) {
      // Without a bundle name the package's own names the app: read it back from what was installed.
      this.bundleInfo = await this.guessInstalled(options.signal);
      this.bundle = this.bundleInfo?.name ?? '';
    } else {
      this.bundle = this.app.bundleId;
      this.bundleInfo = await readBundle(hdc, this.bundle, { signal: options.signal });
    }
    if (this.bundleInfo === undefined) {
      throw unreachable(`${this.bundle || 'the app'} is not installed on ${this.deviceInfo.model}; set app.appPath to a built .hap to install it, or install it with DevEco Studio`);
    }
    this.notice(`driving ${this.bundle} on ${this.deviceInfo.name} (${this.deviceInfo.os}) through hdc ${this.hdcVersion}`);
  }

  /** The bundle a package installed under, when the target named no `bundleId`: the one package installed just now reports. */
  private async guessInstalled(signal: AbortSignal): Promise<BundleInfo | undefined> {
    if (this.app.bundleId !== undefined) return readBundle(this.requireHdc(), this.app.bundleId, { signal });
    return undefined;
  }

  /** Opens the one handle this device serves; a second one at a time would drive the same screen. */
  open(options: OpenHandle): void {
    if (this.handle !== undefined) throw unsupported('the HarmonyOS runtime serves one context at a time on a device. Close the open one first');
    this.handle = options;
    this.forget();
  }

  /** Closes the handle and stops the app it launched, so the next one finds the device as this one did. */
  async close(signal: AbortSignal, timeoutMs: number): Promise<void> {
    this.handle = undefined;
    try {
      await this.stopApp({ signal, timeoutMs: Math.min(timeoutMs, 10_000) });
    } finally {
      if (this.options.keepAwake && !this.timeoutRestored) {
        await this.device?.restoreTimeout({ signal, timeoutMs: 5000 }).catch(() => undefined);
        this.timeoutRestored = true;
      }
      this.forget();
    }
  }

  async dispose(signal: AbortSignal, timeoutMs: number): Promise<void> {
    try {
      await this.close(signal, timeoutMs);
    } finally {
      this.hdc = undefined;
      this.device = undefined;
    }
  }

  /** Every binding of the screen before: after a launch or a stop, none names a control that still exists. */
  private forget(): void {
    this.ids.clear();
    this.identities.clear();
    this.sequence = 0;
  }

  /** The node id for an identity: the one it had before, else a new one, never handed out before since the app launched. */
  private idFor(identity: string): string {
    let id = this.ids.get(identity);
    if (id === undefined) {
      id = `n${(this.sequence += 1)}`;
      this.ids.set(identity, id);
      this.identities.set(id, identity);
    }
    return id;
  }

  /** Read-only checks of this machine and the device for `e2e doctor`. */
  async doctor(info: Pick<EngineDoctorOptions, 'app' | 'projectRoot' | 'signal'>): Promise<readonly EngineDoctorCheck[]> {
    const checks: EngineDoctorCheck[] = [];
    const app = harmonyApp(info.app.declared as Parameters<typeof harmonyApp>[0]);
    let hdc: HdcConnection;
    try {
      hdc = this.connect(app.deviceId ?? this.options.device);
      const version = await hdc.version({ signal: info.signal, timeoutMs: 10_000 });
      checks.push({ id: 'hdc', status: 'pass', message: `hdc ${version}` });
    } catch (cause) {
      return [{ id: 'hdc', status: 'fail', message: (cause as Error).message }];
    }
    let targets: HdcTarget[] = [];
    try {
      targets = await hdc.listTargets({ signal: info.signal, timeoutMs: 10_000 });
    } catch (cause) {
      checks.push({ id: 'device', status: 'fail', message: (cause as Error).message });
    }
    if (targets.length === 0) checks.push({ id: 'device', status: 'fail', message: 'no HarmonyOS device or emulator is connected: plug one in and enable USB debugging, or start an emulator' });
    else if (hdc.target === undefined && targets.length > 1) {
      checks.push({ id: 'device', status: 'fail', message: `${targets.length} devices are connected (${targets.map((target) => target.key).join(', ')}): name one with app.deviceId or harmony({ device })` });
    } else if (hdc.target !== undefined && !targets.some((target) => target.key === hdc.target)) {
      checks.push({ id: 'device', status: 'fail', message: `device ${hdc.target} is not connected; hdc list targets names ${targets.map((target) => target.key).join(', ') || 'no device'}` });
    } else checks.push({ id: 'device', status: 'pass', message: `${targets[0]?.key ?? hdc.target} connected over ${targets[0]?.transport ?? 'USB'}` });
    if (this.options.video === 'frames') {
      checks.push(this.encoder === undefined ? { id: 'ffmpeg', status: 'warn', message: 'no ffmpeg with libx264 or libvpx-vp9: frame recordings are off. Install ffmpeg or set E2E_FFMPEG_PATH' } : { id: 'ffmpeg', status: 'pass', message: 'frame recordings with ' + (this.encoder as Encoder).bin });
    }
    if (app.appPath !== undefined) {
      const local = path.resolve(info.projectRoot, app.appPath);
      checks.push(existsSync(local) ? { id: 'app-path', status: 'pass', message: local } : { id: 'app-path', status: 'fail', message: `app.appPath ${local} does not exist; build the app or fix the path` });
    } else if (app.bundleId !== undefined && targets.length > 0) {
      const installed = await readBundle(hdc, app.bundleId, { signal: info.signal, timeoutMs: 15_000 }).catch(() => undefined);
      checks.push(
        installed === undefined
          ? { id: 'app-installed', status: 'fail', message: `${app.bundleId} is not installed; set app.appPath to a built .hap, or install it with DevEco Studio` }
          : { id: 'app-installed', status: 'pass', message: `${installed.name} ${installed.versionName}` },
      );
    }
    return checks;
  }

  // --- helpers ---

  private requireHdc(): HdcConnection {
    if (this.hdc === undefined) throw invalidState('the HarmonyOS runtime is not started');
    return this.hdc;
  }

  private requireDevice(): Device {
    if (this.device === undefined) throw invalidState('the HarmonyOS runtime is not started');
    return this.device;
  }

  private input(): DeviceInput {
    return new DeviceInput(this.counted());
  }

  /** The connection every input goes through: each input it carries makes the read before it stale. */
  private counted(): HdcConnection {
    this.countedConnection ??= new Proxy(this.requireHdc(), {
      get: (target, property, receiver) => {
        const value: unknown = Reflect.get(target, property, receiver);
        if (typeof value !== 'function') return value;
        if (property !== 'shell') return value.bind(target);
        return (args: readonly string[], options?: HdcRunOptions) => {
          if (args[0] === 'uinput' || (args[0] === 'uitest' && args[1] === 'uiInput')) this.inputSerial += 1;
          return target.shell(args, options);
        };
      },
    });
    return this.countedConnection;
  }

  private countedConnection: HdcConnection | undefined;
  /** How many inputs went to the device since the runtime started. */
  private inputSerial = 0;
  /** The last read of the screen and what makes it current: nothing was sent to the device since, and it is moments old. */
  private lastRead: { readonly read: Read; readonly at: number; readonly serial: number } | undefined;

  /** The app must be open for a read or an input on its screen. */
  private requireApp(): void {
    if (!this.opened) throw invalidState(`${this.bundle} is not open; call app.open() before reading or acting on its screen`);
  }

  /** The path on the device of one dump or capture: a fixed name per process, so each overwrites the last and none pile up. */
  private remote(extension: string): string {
    this.remoteSequence += 1;
    return `${this.options.remoteDir}/e2e-${process.pid}-${extension === 'png' ? 'screen' : 'layout'}.${extension}`;
  }

  private run(call: EngineCall): HdcRunOptions {
    return { signal: call.signal, timeoutMs: Math.max(250, call.timeoutMs) };
  }

  /** The display's facts, read again when a layout dump shows another size: a foldable changes both when it folds. */
  private async ensureDisplay(layout: RawLayout, call: EngineCall): Promise<Display> {
    if (this.display !== undefined && this.display.width === layout.display.width && this.display.height === layout.display.height) return this.display;
    const display = await readDisplay(this.requireHdc(), this.run(call));
    if (display === undefined || !(display.density > 0)) throw failure('the device did not report its display density, so the screen cannot be measured in logical pixels');
    this.display = display;
    return display;
  }

  /**
   * One read of the screen: the layout dump, projected. The app's process
   * gone is `APP_UNREACHABLE`; a locked device is `APP_UNREACHABLE` too,
   * as no input would reach the app; an app that runs but shows no window
   * is in the background, `INVALID_STATE`, which `app.open()` ends.
   */
  async read(call: EngineCall, options: { readonly fresh?: boolean } = {}): Promise<Read> {
    this.requireApp();
    // Two steps in a row that both read the screen, as a locator followed by the action on what it found, share one
    // read while nothing was sent to the device in between: only the app itself could have changed it, and within a moment.
    const last = this.lastRead;
    if (options.fresh !== true && last !== undefined && last.serial === this.inputSerial && Date.now() - last.at <= READ_REUSE_MS) return last.read;
    return this.queue.run(async () => {
      const remote = this.remote('json');
      await this.requireHdc().shell(['uitest', 'dumpLayout', '-p', remote], this.run(call));
      const json = await this.requireHdc().shell(['cat', remote], this.run(call));
      const layout = parseLayout(json);
      if (layout === undefined) throw failure('uitest dumpLayout did not answer a layout');
      const display = await this.ensureDisplay(layout, call);
      const projected = project(layout, this.bundle, { density: display.density, identityOf: (node: RawNode) => identityOf(node, layout), idFor: (identity) => this.idFor(identity), maxNodes: this.options.maxNodes });
      const windows = projected.windows;
      const keyboardVisible = keyboardWindows(layout).length > 0;
      const locked = showsLockScreen(layout);
      // Under a system dialog the app may show no window of its own: the dialog is what there is to read and to act on.
      if (windows.length === 0 && projected.systemDialogs.length === 0) {
        if (locked) throw unreachable(`the device is locked, so ${this.bundle} cannot be read or driven; unlock the screen and run again`);
        const running = await readPid(this.requireHdc(), this.bundle, this.run(call));
        if (running === undefined) {
          this.opened = false;
          throw unreachable(`${this.bundle} is no longer running; it may have crashed or been closed. Open it again with app.open()`);
        }
        // In the background, or not shown yet: nothing on it can be read, and no later read changes that until the app comes forward.
        throw invalidState(`${this.bundle} runs but shows no window; it is in the background or still opening. Bring it forward with app.open()`);
      }
      const read: Read = { layout, projected, keyboardVisible, locked, windows, systemDialogs: projected.systemDialogs };
      this.lastRead = { read, at: Date.now(), serial: this.inputSerial };
      return read;
    }, call.signal);
  }

  /** Waits until the app shows a window, or until just before the call's budget ends, so the failure can say what covered the screen. */
  private async waitOnScreen(call: EngineCall): Promise<void> {
    const deadline = Date.now() + Math.max(0, call.timeoutMs - WAIT_MARGIN_MS);
    for (;;) {
      if (call.signal.aborted) throw new EngineError('CANCELLED', 'waiting for the app was cancelled', { retryable: false });
      try {
        const read = await this.read({ ...call, timeoutMs: Math.max(250, Math.min(call.timeoutMs, deadline - Date.now())) });
        if (read.windows.length > 0) return;
        if (Date.now() >= deadline) {
          const title = read.projected.all.find((node) => node.role === 'dialog')?.name;
          throw unreachable(
            `${this.bundle} showed no window within ${String(Math.round(call.timeoutMs))}ms${title === undefined ? '' : `: the system dialog "${title}" covers the screen. Dismiss it in the test, as in screen.getByRole('dialog').getByRole('button', { name: '确定' }).tap()`}`,
          );
        }
      } catch (cause) {
        // A window that has not opened yet is waited for; one the app will never show ends the wait at the deadline.
        if (cause instanceof EngineError && (cause.code === 'NODE_STALE' || cause.code === 'INVALID_STATE') && Date.now() < deadline) {
          await sleep(250, call.signal);
          continue;
        }
        if (cause instanceof EngineError && cause.code === 'APP_UNREACHABLE' && Date.now() < deadline && !/crashed|no longer running/u.test(cause.message)) {
          await sleep(250, call.signal);
          continue;
        }
        throw cause;
      }
    }
  }

  // --- observation ---

  /** One snapshot of the app's screen, with masked pixels when asked for. */
  async observe(options: EngineObserveOptions, call: EngineCall): Promise<EngineSnapshot> {
    if (options.fullPage === true) throw unsupported('a HarmonyOS screen has no page beyond what it shows, so a full-page screenshot is not supported; take the screen');
    const budget = budgetOf(call, 'harmony observe');
    return budget.run(async () => {
      const read = await this.read(budget.call, { fresh: true });
      const display = this.display as Display;
      const snapshot: EngineSnapshot = {
        location: this.location(read),
        root: read.projected.root,
        viewport: { width: round(display.width / display.density), height: round(display.height / display.density) },
        ...(read.projected.truncated ? { truncated: true } : {}),
        keyboardVisible: read.keyboardVisible,
      };
      if (options.pixels !== true) return snapshot;
      const secure = this.secureRects(read);
      const pixels = await this.capture(budget.call);
      if (pixels === undefined) return secure.length === 0 ? snapshot : { ...snapshot, maskedRegionCount: 0 };
      const masked = await maskedPng(pixels, secure);
      // A capture that could not be masked withholds the screenshot and still counts the regions, which the harness reads as unproven masking.
      if (masked === undefined) return { ...snapshot, maskedRegionCount: secure.length };
      return { ...snapshot, pixels: { data: masked, mediaType: 'image/png', scale: display.density }, maskedRegionCount: secure.length };
    });
  }

  /** Where the app is, as its bundle and the page its first window shows. */
  private location(read: Read): string {
    const page = read.windows[0]?.attributes['pagePath'] ?? read.windows[0]?.children[0]?.attributes['pagePath'];
    return page === undefined || page === '' ? this.bundle : `${this.bundle}/${page}`;
  }

  /** The boxes of every secure field on screen, in physical pixels. */
  private secureRects(read: Read): Rect[] {
    const rects: Rect[] = [];
    for (const node of read.projected.all) {
      if (node.states?.secure !== true) continue;
      const px = read.projected.details.get(node)?.px;
      if (hasArea(px)) rects.push(px);
    }
    return rects;
  }

  /** A PNG of the whole display, as `uitest screenCap` writes it. */
  private async capture(call: EngineCall): Promise<Uint8Array | undefined> {
    const remote = this.remote('png');
    const hdc = this.requireHdc();
    await hdc.shell(['uitest', 'screenCap', '-p', remote], this.run(call));
    return hdc.readFile(remote, this.run(call));
  }

  /** Resolves an expression against a fresh read of the screen. */
  async locate(expression: LocatorExpression, call: EngineCall): Promise<readonly SemanticNode[]> {
    const budget = budgetOf(call, 'harmony locate');
    return budget.run(async () => {
      const read = await this.read(budget.call);
      // The root alone is the tree: every node under it is a candidate.
      const found = resolveExpression(expression, [read.projected.root], {});
      return found.map((node) => withEmpty(node, read));
    });
  }

  /** How much of a node is inside the display, without scrolling. */
  async measureViewportIntersection(ref: NodeRef, call: EngineCall): Promise<ViewportIntersection> {
    const budget = budgetOf(call, 'harmony toBeInViewport');
    return budget.run(async () => {
      const read = await this.read(budget.call);
      const node = this.fresh(ref, read);
      return viewportIntersection(node, read.projected.details, read.layout.display);
    });
  }

  /** The node a ref names in a fresh read: retryable `NODE_STALE` when it is gone. */
  private fresh(ref: NodeRef, read: Read): SemanticNode {
    const identity = this.identities.get(ref.id);
    const node = identity === undefined ? undefined : read.projected.all.find((candidate) => read.projected.details.get(candidate)?.identity === identity);
    if (node === undefined) throw stale(`the node ${ref.id} is no longer on screen; resolve the locator again`);
    return node;
  }

  /** Facts about what the handle runs on, for the trace page. */
  info(): HarmonyFacts {
    const display = this.display;
    return {
      device: this.deviceInfo?.name ?? 'unknown',
      os: `${this.deviceInfo?.os ?? 'unknown'} (API ${this.deviceInfo?.api ?? '?'})`,
      api: this.deviceInfo?.api ?? 'unknown',
      bundleName: this.bundle,
      hdc: `${this.hdcVersion}${display === undefined ? '' : `, ${display.width}x${display.height} px at ${display.density}`}`,
    };
  }

  /** Reports an event of the handle's own, when the runner listens. */
  private report(event: EngineEvent): void {
    this.handle?.onEvent?.(event);
  }

  // --- the app ---

  /** Launches the app, or brings it forward, and waits until it shows a window. */
  async openApp(given: unknown, call: EngineCall): Promise<void> {
    const options = (given ?? {}) as AppOpenOptions;
    rejectOpenOptions(options);
    const budget = budgetOf(call, 'harmony app.open');
    await budget.run(async () => {
      const device = this.requireDevice();
      const hdc = this.requireHdc();
      // Three questions to the device at once: is its screen on, is it locked, does the app run.
      const [power, locked, running] = await Promise.all([
        readPowerState(hdc, this.run(budget.call)),
        this.locked(budget),
        readPid(hdc, this.bundle, this.run(budget.call)),
      ]);
      if (power !== 'AWAKE') await hdc.shell(['power-shell', 'wakeup'], this.run(budget.call));
      if (this.options.keepAwake && this.timeoutRestored) {
        await device.keepAwake(30 * 60_000, this.run(budget.call));
        this.timeoutRestored = false;
      }
      if (locked === true) {
        if (!this.options.unlock || !(await this.unlock(budget))) {
          throw unreachable('the device is locked, so the app cannot be opened; unlock the screen, or set harmony({ unlock: false }) to make this explicit');
        }
      }
      this.forget();
      if (options.restart === true || running === undefined) {
        if (running !== undefined) await device.stop(this.bundle, this.run(budget.call));
        this.stopLogs();
        this.opened = false;
        const request: LaunchRequest = { bundle: this.bundle, abilityName: this.app.abilityName, moduleName: this.app.moduleName, uri: options.uri, parameters: options.launchArguments ?? this.app.launchArguments };
        await device.launch(request, this.ability(), this.run(budget.call));
      } else {
        // Running, in the background or the foreground: a start without a restart brings it forward and delivers a new want.
        const request: LaunchRequest = { bundle: this.bundle, abilityName: this.app.abilityName, moduleName: this.app.moduleName, uri: options.uri, parameters: options.launchArguments };
        await device.launch(request, this.ability(), this.run(budget.call));
      }
      this.opened = true;
      await this.waitOnScreen(budget.call);
      await this.startLogs(budget.call);
      if (this.videoPending) {
        this.videoPending = false;
        await this.startSystemRecording(budget.call);
      }
    });
  }

  /**
   * Swipes the lock screen away, as a person without a lock credential does,
   * and reads whether it opened. A screen with a PIN or a password shows its
   * entry instead and stays locked.
   */
  private async unlock(budget: CallBudget): Promise<boolean> {
    const remote = this.remote('json');
    const hdc = this.requireHdc();
    await hdc.shell(['uitest', 'dumpLayout', '-p', remote], this.run(budget.call));
    const layout = parseLayout(await hdc.shell(['cat', remote], this.run(budget.call)));
    const height = layout?.display.height ?? 2400;
    const width = layout?.display.width ?? 1080;
    const from = { x: Math.round(width / 2), y: Math.round(height * 0.9) };
    const to = { x: from.x, y: Math.round(height * 0.25) };
    await this.touch(['-m', String(from.x), String(from.y), String(to.x), String(to.y), '400'], this.run(budget.call));
    await sleep(1200, budget.call.signal);
    return !(await this.locked(budget));
  }

  /** Whether the lock screen is showing: the window manager says so in a quarter of a second, where reading the screen takes over a second. */
  private async locked(budget: CallBudget): Promise<boolean> {
    const state = await readLocked(this.requireHdc(), this.run(budget.call));
    if (state !== undefined) return state;
    return showsLockScreenOn(this.requireHdc(), this.remote('json'), this.run(budget.call));
  }

  /** The ability `aa start` names when a launch names none. */
  private ability(): { ability: string; module: string | undefined } {
    const info = this.bundleInfo;
    if (info === undefined) return { ability: this.app.abilityName ?? 'EntryAbility', module: this.app.moduleName };
    if (this.app.abilityName !== undefined) return { ability: this.app.abilityName, module: this.app.moduleName ?? info.abilities.find((ability) => ability.name === this.app.abilityName)?.module };
    const entry = info.abilities.find((ability) => ability.entry) ?? info.abilities.find((ability) => ability.module === info.entryModule) ?? info.abilities[0];
    return entry === undefined ? { ability: 'EntryAbility', module: this.app.moduleName ?? info.entryModule } : { ability: entry.name, module: this.app.moduleName ?? entry.module };
  }

  /** Streams the app's log lines from the process that runs now. */
  private async startLogs(call: EngineCall): Promise<void> {
    this.stopLogs();
    const pid = await readPid(this.requireHdc(), this.bundle, this.run(call));
    this.pid = pid;
    if (pid === undefined) return;
    const stream = this.openLogs(pid, this.bundle);
    stream.start((event) => this.report(event));
    this.hilog = stream;
  }

  private stopLogs(): void {
    const stream = this.hilog;
    this.hilog = undefined;
    if (stream !== undefined) void stream.stop();
  }

  /** Stops the app and ends the session's hold on it. */
  async closeApp(signal: AbortSignal, timeoutMs: number): Promise<void> {
    await this.stopApp({ signal, timeoutMs });
  }

  private async stopApp(options: HdcRunOptions): Promise<void> {
    this.opened = false;
    this.stopLogs();
    if (this.bundle !== '' && this.device !== undefined) await this.device.stop(this.bundle, options);
    this.forget();
  }

  /** Clears the app's data and leaves it closed. */
  async reset(call: EngineCall): Promise<void> {
    const budget = budgetOf(call, 'harmony storage clear');
    await budget.run(async () => {
      const device = this.requireDevice();
      // Nothing to refuse: `bm clean` erases the data of any installed app, so the app is stopped only once the reset can go ahead.
      this.opened = false;
      this.stopLogs();
      await device.stop(this.bundle, this.run(budget.call));
      await device.clearData(this.bundle, this.run(budget.call));
      this.forget();
    });
  }

  /** Opens a link into the app: a path against the target's `linkBase`, or an absolute link on its scheme. */
  async navigate(options: { readonly url: string; readonly options?: unknown }, call: EngineCall): Promise<void> {
    rejectUnknownOptions('screen.navigate', options.options as object | undefined, []);
    const link = resolveLink(options.url, this.app.linkBase);
    const budget = budgetOf(call, 'harmony navigate');
    await budget.run(async () => {
      this.requireApp();
      await this.requireDevice().launch({ bundle: this.bundle, uri: link, abilityName: this.app.abilityName, moduleName: this.app.moduleName }, this.ability(), this.run(budget.call));
      await this.waitOnScreen(budget.call);
    });
  }

  /** The device's Back key: one page back, or the keyboard hidden when it shows. */
  async back(call: EngineCall): Promise<void> {
    const budget = budgetOf(call, 'harmony back');
    await budget.run(async () => {
      this.requireApp();
      await budget.send(() => this.input().key([KEY_BACK], this.run(budget.call)));
    });
  }

  /** Installs a package over the app, or removes the app from the device. */
  async install(local: string | undefined, call: EngineCall): Promise<string> {
    const budget = budgetOf(call, 'harmony app.install');
    return budget.run(async () => {
      const target = path.resolve(this.projectRoot, local ?? this.app.appPath ?? '');
      if (local === undefined && this.app.appPath === undefined) throw notActionable('app.install() needs the package to install, or app.appPath on the target');
      await this.stopApp(this.run(budget.call));
      await this.requireDevice().install(target, this.bundle, this.run(budget.call));
      this.bundleInfo = await readBundle(this.requireHdc(), this.bundle, this.run(budget.call));
      return target;
    });
  }

  /** Runs one shell command on the device, as `hdc shell` does, and answers what it printed. */
  async shell(command: string, call: EngineCall): Promise<string> {
    const budget = budgetOf(call, 'harmony shell');
    return budget.run(async () => this.requireHdc().shellLine(command, this.run(budget.call)));
  }

  // --- keyboard ---

  /** Whether the soft keyboard shows. */
  async keyboardShown(call: EngineCall): Promise<boolean> {
    const budget = budgetOf(call, 'harmony keyboard isShown');
    return budget.run(async () => (await this.read(budget.call)).keyboardVisible);
  }

  /** The focused text field of a read, when one holds focus. */
  private focusedField(read: Read): SemanticNode | undefined {
    return read.projected.all.find((node) => node.states?.focused === true && isTextField(read.projected.details.get(node)?.type ?? ''));
  }

  /** Types into the focused field, clearing it first with `replace`. */
  async typeText(text: string, replace: boolean, call: EngineCall): Promise<void> {
    const budget = budgetOf(call, 'harmony keyboard type');
    await budget.run(async () => {
      const read = await this.read(budget.call);
      if (this.focusedField(read) === undefined) throw notActionable('nothing that takes text has focus; tap a field first');
      const input = this.input();
      if (replace) await budget.send(() => input.key(SELECT_ALL, this.run(budget.call)));
      await budget.send(() => input.typeText(text, this.run(budget.call)));
    });
  }

  /** Sends one key of the grammar to whatever holds focus. */
  async pressKey(key: string, modifiers: readonly string[] | undefined, call: EngineCall): Promise<void> {
    const chord = keyChord([...(modifiers ?? []), key].join('+'));
    const budget = budgetOf(call, 'harmony keyboard press');
    await budget.run(async () => {
      this.requireApp();
      await budget.send(() => this.input().key(chord.codes, this.run(budget.call)));
    });
  }

  /** Hides the soft keyboard when it shows; a device with no keyboard showing sends nothing. */
  async dismissKeyboard(call: EngineCall): Promise<void> {
    const budget = budgetOf(call, 'harmony keyboard dismiss');
    await budget.run(async () => {
      const shown = (await this.read(budget.call)).keyboardVisible;
      if (shown) await budget.send(() => this.input().key([KEY_BACK], this.run(budget.call)));
    });
  }

  // --- actions ---

  /** One action on a node a ref names, on a fresh read of the screen, with the device's own actionability checks. */
  async perform(ref: NodeRef, action: LocatorAction, call: EngineCall): Promise<void> {
    const budget = budgetOf(call, `harmony ${action.kind}`);
    await budget.run(async () => {
      this.requireApp();
      if (ref.id === ROOT_ID) {
        const read = await this.read(budget.call);
        const box = this.appWindow(read);
        if (action.kind === 'swipe') return this.swipeBox(box, action, budget);
        if (action.kind === 'scrollTo') return this.scrollToBox(box, action.edge, budget);
        throw unsupported(`the viewport takes a swipe or scrollTo, not ${action.kind}`);
      }
      const read = await this.read(budget.call);
      const node = this.fresh(ref, read);
      await this.onNode(node, read, action, budget);
    });
  }

  /** One touch at a viewport point, in logical pixels, with no node behind it. */
  async performAt(point: ViewportPoint, action: PointerAction, call: EngineCall): Promise<void> {
    const budget = budgetOf(call, `harmony ${action.kind} at a point`);
    await budget.run(async () => {
      this.requireApp();
      const density = (this.display as Display).density;
      const from = toPixels(point, density);
      switch (action.kind) {
        case 'tap':
          return budget.send(() => this.input().tap(from, this.run(budget.call)));
        case 'doubleTap':
          return budget.send(() => this.input().doubleTap(from, this.run(budget.call)));
        case 'longPress':
          return this.hold(from, action.durationMs ?? LONG_PRESS_MS, budget);
        case 'dragTo':
          return this.touchDrag(from, toPixels(action.target, density), budget);
        case 'swipe':
          return this.swipeBox({ x: from.x, y: from.y, width: 1, height: 1 }, action, budget);
        case 'swipeTo': {
          const to = toPixels(action.target, density);
          const duration = action.durationMs ?? 500;
          this.requireTime(budget, duration);
          return budget.send(() => this.touch(['-m', String(from.x), String(from.y), String(to.x), String(to.y), String(duration)], this.run(budget.call)));
        }
        default:
          throw unsupported(`a HarmonyOS device cannot ${action.kind} at a point`);
      }
    });
  }

  /** The node actions, each on the node's fresh box. */
  private async onNode(node: SemanticNode, read: Read, action: LocatorAction, budget: CallBudget): Promise<void> {
    const details = read.projected.details.get(node);
    const type = details?.type ?? '';
    const field = isTextField(type);
    switch (action.kind) {
      case 'tap':
        return budget.send(() => this.input().tap(this.visibleCenter(node, read), this.run(budget.call))).then(() => this.settle(budget));
      case 'doubleTap':
        return budget.send(() => this.input().doubleTap(this.visibleCenter(node, read), this.run(budget.call))).then(() => this.settle(budget));
      case 'multiTap': {
        const point = this.visibleCenter(node, read);
        for (let index = 0; index < Math.max(3, action.count); index += 1) {
          if (index > 0) await sleep(MULTI_TAP_GAP_MS, budget.call.signal);
          await budget.send(() => this.input().tap(point, this.run(budget.call)));
        }
        return this.settle(budget);
      }
      case 'longPress':
        return this.hold(this.visibleCenter(node, read), action.durationMs ?? LONG_PRESS_MS, budget);
      case 'fill': {
        if (!field) throw notActionable(`fill needs a text field, and ${this.describe(node)} is not one`);
        const point = this.visibleCenter(node, read);
        await budget.send(() => this.input().tap(point, this.run(budget.call)));
        // The tap placed the caret: select everything, so the typed text replaces it.
        await this.input().key(SELECT_ALL, this.run(budget.call));
        if (action.value !== '') await this.input().typeText(action.value, this.run(budget.call));
        return this.settle(budget);
      }
      case 'clear': {
        if (!field) throw notActionable(`clear needs a text field, and ${this.describe(node)} is not one`);
        const point = this.visibleCenter(node, read);
        await budget.send(() => this.input().tap(point, this.run(budget.call)));
        await this.input().key(SELECT_ALL, this.run(budget.call));
        await this.input().key([BACKSPACE], this.run(budget.call));
        return this.settle(budget);
      }
      case 'press': {
        const chord = keyChord(action.key);
        if (field && node.states?.focused !== true) {
          await budget.send(() => this.input().tap(this.visibleCenter(node, read), this.run(budget.call)));
        } else if (!field && node.states?.focused !== true) {
          throw notActionable(`press needs a focused field or a text field to focus, and ${this.describe(node)} is neither`);
        }
        await this.input().key(chord.codes, this.run(budget.call));
        return this.settle(budget);
      }
      case 'check':
      case 'uncheck': {
        const wanted = action.kind === 'check';
        if (node.states?.checked === undefined) throw notActionable(`${this.describe(node)} has no checked state to set`);
        if (node.states.checked === wanted) return;
        return budget.send(() => this.input().tap(this.visibleCenter(node, read), this.run(budget.call))).then(() => this.settle(budget));
      }
      case 'focus':
        if (!field) throw notActionable(`focus needs a text field, and ${this.describe(node)} is not one`);
        if (node.states?.focused === true) return;
        return budget.send(() => this.input().tap(this.visibleCenter(node, read), this.run(budget.call)));
      case 'blur':
        if (read.keyboardVisible) return budget.send(() => this.input().key([KEY_BACK], this.run(budget.call)));
        return;
      case 'scrollIntoView':
        return this.scrollIntoView(node, read, budget);
      case 'scrollTo': {
        const box = boxOf(node, read.projected.details);
        if (!hasArea(box)) throw notActionable(`${this.describe(node)} has no box to scroll`);
        return this.scrollToBox(box, action.edge, budget);
      }
      case 'selectOption':
        return this.selectOption(node, read, action.value, budget);
      case 'dragTo': {
        const target = this.fresh(action.target, read);
        const from = this.visibleCenter(node, read);
        const to = this.visibleCenter(target, read);
        return this.touchDrag(from, to, budget);
      }
      case 'swipe': {
        const box = boxOf(node, read.projected.details);
        if (!hasArea(box)) throw notActionable(`${this.describe(node)} has no box to swipe`);
        return this.swipeBox(box, action, budget);
      }
      default:
        throw unsupported(`a HarmonyOS device cannot ${action.kind}`);
    }
  }

  /** A node as a step's error names it: its role and id. */
  private describe(node: SemanticNode): string {
    return `${node.role ?? 'the node'} ${node.testId ?? node.ref.id}`;
  }

  /** The box of the app's first window, else the whole display: a system dialog shows with no app window under it. */
  private appWindow(read: Read): Rect {
    return read.windows.length === 0 ? read.layout.display : (windowRect(read.windows[0] as RawNode) ?? read.layout.display);
  }

  /** The center of what shows of a node: `NOT_ACTIONABLE` for one hidden, disabled, or off screen. */
  private visibleCenter(node: SemanticNode, read: Read): { x: number; y: number } {
    if (node.states?.hidden === true) throw notActionable(`${this.describe(node)} is not visible`);
    if (node.states?.disabled === true) throw notActionable(`${this.describe(node)} is disabled`);
    const px = boxOf(node, read.projected.details);
    if (!hasArea(px)) throw notActionable(`${this.describe(node)} has no area on screen`);
    const window = this.appWindow(read);
    const shown = intersection(px, window);
    if (shown === undefined) throw notActionable(`${this.describe(node)} is outside the app's window; scroll it into view first`);
    return center(shown);
  }

  /** A press held on a point for `durationMs`. */
  private async hold(point: { x: number; y: number }, durationMs: number, budget: CallBudget): Promise<void> {
    const duration = Math.max(100, Math.min(60_000, durationMs));
    this.requireTime(budget, duration);
    await budget.send(() => this.touch(['-d', String(point.x), String(point.y), '-i', String(duration), '-u', String(point.x), String(point.y)], this.run(budget.call)));
    return this.settle(budget);
  }

  /** A drag that presses first, as a person drags an item onto another. */
  private async touchDrag(from: { x: number; y: number }, to: { x: number; y: number }, budget: CallBudget): Promise<void> {
    const press = 500;
    const total = press + 500;
    this.requireTime(budget, total);
    await budget.send(() => this.touch(['-g', String(from.x), String(from.y), String(to.x), String(to.y), String(press), String(total)], this.run(budget.call)));
    return this.settle(budget);
  }

  /** One touch command of `uinput -T`. */
  private touch(args: readonly string[], options: HdcRunOptions): Promise<void> {
    return this.counted()
      .shell(['uinput', '-T', ...args], options)
      .then((out) => {
        if (/error|invalid|fail/iu.test(out) && !/does not work/iu.test(out)) throw failure(`uinput refused the touch: ${out.split('\n')[0] ?? ''}`.trim());
      });
  }

  /** A scroll gesture across `box`: `distance` of its length along `direction`, over `durationMs`. */
  private async swipeBox(box: Rect, action: SwipeAction, budget: CallBudget): Promise<void> {
    const distance = Math.min(1, Math.max(0.01, action.distance));
    const duration = Math.max(50, action.durationMs);
    const vertical = action.direction === 'up' || action.direction === 'down';
    // The finger moves against the direction the content goes: a swipe up scrolls down.
    const length = (vertical ? box.height : box.width) * distance;
    const sign = action.direction === 'down' || action.direction === 'right' ? 1 : -1;
    const start = { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height * 0.75) };
    const end = { x: start.x, y: start.y };
    if (vertical) end.y = Math.round(start.y - sign * length);
    else {
      start.x = Math.round(box.x + box.width * 0.25);
      start.y = Math.round(box.y + box.height / 2);
      end.x = Math.round(start.x - sign * length);
    }
    this.requireTime(budget, duration);
    await budget.send(() => this.touch(['-m', String(start.x), String(start.y), String(end.x), String(end.y), String(duration)], this.run(budget.call)));
    return this.settle(budget);
  }

  /** Scrolls a box to one of its edges: drags until the screen reads the same as after the drag before. */
  private async scrollToBox(box: Rect, edge: 'top' | 'bottom' | 'left' | 'right', budget: CallBudget): Promise<void> {
    // The content moves toward the edge it still has to reach: the bottom edge needs a scroll down, whose finger drags up.
    const direction = edge === 'bottom' ? 'down' : edge === 'top' ? 'up' : edge === 'right' ? 'right' : 'left';
    let previous: string | undefined;
    for (let step = 0; step < MAX_SCROLL_STEPS; step += 1) {
      budget.check();
      await this.swipeBox(box, { kind: 'swipe', direction, distance: 0.9, durationMs: SCROLL_STEP.durationMs }, budget);
      const after = await this.contentSignature(budget);
      const line = JSON.stringify(after);
      if (line === previous) return;
      previous = line;
    }
  }

  /** The boxes of the app's nodes, as a fingerprint of what a scroll changed. */
  private async contentSignature(budget: CallBudget): Promise<string> {
    const read = await this.read(budget.call);
    return JSON.stringify(read.projected.all.flatMap((node) => boxOf(node, read.projected.details) ?? []));
  }

  /** Scrolls the node's nearest scrollable ancestor, else the viewport, until the node shows whole. */
  private async scrollIntoView(node: SemanticNode, read: Read, budget: CallBudget): Promise<void> {
    const window = this.appWindow(read);
    let current = node;
    let currentRead = read;
    for (let step = 0; step < MAX_SCROLL_STEPS; step += 1) {
      budget.check();
      const px = boxOf(current, currentRead.projected.details);
      if (!hasArea(px)) throw notActionable(`${this.describe(current)} has no box to scroll to`);
      const shown = intersection(px, window);
      if (shown !== undefined && shown.width >= px.width - 1 && shown.height >= px.height - 1) return;
      const container = this.scrollContainer(current, currentRead) ?? window;
      const overflowTop = window.y - px.y;
      const overflowBottom = px.y + px.height - (window.y + window.height);
      const distance = Math.min(1, Math.max(0.2, (Math.max(overflowTop, overflowBottom) + 16) / container.height));
      // Content above the window scrolls back into it with a scroll up (the finger drags down); content below with a scroll down.
      const direction = overflowTop > 0 ? 'up' : 'down';
      await this.swipeBox(container, { kind: 'swipe', direction, distance, durationMs: SCROLL_STEP.durationMs }, budget);
      currentRead = await this.read(budget.call);
      current = this.fresh(current.ref, currentRead);
    }
  }

  /** The node itself when it scrolls, else its nearest ancestor that does. */
  private scrollContainer(node: SemanticNode, read: Read): Rect | undefined {
    const details = read.projected.details;
    if (details.get(node)?.scrollable === true) return details.get(node)?.px;
    for (const ancestor of this.ancestors(node, read)) {
      if (details.get(ancestor)?.scrollable === true) return details.get(ancestor)?.px;
    }
    return undefined;
  }

  /** The chain of a node's ancestors, its parent first. */
  private ancestors(node: SemanticNode, read: Read): SemanticNode[] {
    const chain: SemanticNode[] = [];
    const walk = (current: SemanticNode): boolean => {
      if (current === node) return true;
      chain.push(current);
      for (const child of current.children ?? []) {
        if (walk(child)) return true;
      }
      chain.pop();
      return false;
    };
    walk(read.projected.root);
    return chain.toReversed();
  }

  /** Picks an option of a select: opens it, reads the options that appear, and taps the one named. */
  private async selectOption(node: SemanticNode, read: Read, option: string | { label?: string; value?: string; index?: number }, budget: CallBudget): Promise<void> {
    if ((node.role ?? '') !== 'combobox') throw notActionable(`selectOption needs a select, and ${this.describe(node)} is not one`);
    await budget.send(() => this.input().tap(this.visibleCenter(node, read), this.run(budget.call)));
    const opened = await this.read(budget.call);
    const options = opened.projected.all.filter((candidate) => candidate.role === 'option');
    if (options.length === 0) throw notActionable(`${this.describe(node)} showed no options to select`);
    const wanted = typeof option === 'string' ? option : option.label ?? option.value;
    const picked = wanted === undefined ? options[(typeof option === 'object' ? option.index : undefined) ?? 0] : options.find((candidate) => (candidate.name ?? candidate.text ?? '') === wanted);
    if (picked === undefined) throw notActionable(`${this.describe(node)} has no option ${JSON.stringify(wanted ?? option)}`);
    await budget.send(() => this.input().tap(this.visibleCenter(picked, opened), this.run(budget.call)));
    return this.settle(budget);
  }

  /** Throws `OPERATION_TIMEOUT` when the remaining budget cannot fit `ms` of input, before any of it goes out. */
  private requireTime(budget: CallBudget, ms: number): void {
    budget.check();
    if (budget.deadline.remaining() < ms) {
      throw new EngineError('OPERATION_TIMEOUT', `${budget.label} needs ${String(ms)}ms and ${String(Math.max(0, Math.round(budget.deadline.remaining())))}ms remain`, { retryable: false });
    }
  }

  /** After an input the agent sent, waits for the transition it started to settle, so the agent's next read is of the screen it caused. */
  private async settle(budget: CallBudget): Promise<void> {
    if (budget.call.origin === 'agent' && this.options.settleMs > 0 && budget.live()) await sleep(this.options.settleMs, budget.call.signal).catch(() => undefined);
  }

  // --- artifacts ---

  /** A PNG of the display with every secure field painted black. */
  async screenshot(options: EngineScreenshotOptions, call: EngineCall): Promise<Blob> {
    if (options.fullPage === true) throw unsupported('a HarmonyOS screen has no page beyond what it shows, so a full-page screenshot is not supported; take the screen');
    const budget = budgetOf(call, 'harmony screenshot');
    const png = await budget.run(async () => {
      const read = await this.read(budget.call);
      const bytes = await this.capture(budget.call);
      if (bytes === undefined) throw failure('uitest screenCap wrote no image');
      const masked = await maskedPng(bytes, this.secureRects(read));
      if (masked === undefined) throw failure('uitest screenCap wrote an image that is not a PNG');
      return masked;
    });
    return new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' });
  }

  /** Starts recording the display: with the device's recorder, or with a series of captures encoded when the recording stops. */
  async startVideo(call: EngineCall): Promise<void> {
    if (!this.canRecord) return Promise.reject(unsupported('video recording is off for this target: harmony({ video }) names how it records'));
    if (this.recording !== undefined || this.recorder !== undefined || this.videoPending) return Promise.reject(invalidState('a recording is already running'));
    if (this.options.video === 'system') {
      // Before the app opens the device may be locked: the recorder starts then, once it is not.
      if (!this.opened) {
        this.videoPending = true;
        return;
      }
      return this.startSystemRecording(call);
    }
    const budget = budgetOf(call, 'harmony startVideo');
    // The runner starts the recording before the app opens: the display is captured whatever it shows.
    return budget.run(async () => {
      const remote = this.remote('jpeg');
      const hdc = this.requireHdc();
      const recording = new ScreenRecording(
        async (local) => {
          await hdc.shell(['snapshot_display', '-f', remote], { timeoutMs: 15_000 });
          await hdc.run(['file', 'recv', remote, local], { timeoutMs: 15_000 });
        },
        this.encoder as Encoder,
        remote,
      );
      recording.start();
      this.recording = recording;
    });
  }

  /** Starts the screen recorder of the device, from its control center. */
  private async startSystemRecording(call: EngineCall): Promise<void> {
    const budget = budgetOf(call, 'harmony startVideo');
    await budget.run(async () => {
      const recorder = (this.recorder ??= new SystemRecorder(this.requireHdc(), this.options.remoteDir));
      await recorder.start();
    });
  }

  /** Stops the recording and answers the video it made; none when it captured nothing. */
  async stopVideo(call: EngineCall): Promise<readonly VideoFile[]> {
    this.videoPending = false;
    const recording = this.recording;
    const recorder = this.recorder;
    this.recording = undefined;
    this.recorder = undefined;
    if (recorder !== undefined) return recorder.stop(this.options.keepRecordings);
    if (recording === undefined) return [];
    return recording.stop({ signal: call.signal });
  }

}

/**
 * The identity of a dump entry: its `hashcode` while it lives, beside what it
 * is, since a window reuses a node's number for another node after a page
 * change, and a ref from the page before must not bind to that one. An
 * entry without a `hashcode` is told apart by its place in the dump.
 */
function identityOf(node: RawNode, layout: RawLayout): string {
  const a = node.attributes;
  const what = `${a['type'] ?? ''}|${a['id'] ?? ''}|${a['key'] ?? ''}|${a['text'] ?? ''}|${a['hint'] ?? ''}`;
  const hash = a['hashcode'];
  if (layout.web.has(node)) return `web:${a['hierarchy'] ?? ''}|${what}`;
  if (hash !== undefined && hash !== '') return `${hash}|${what}`;
  return `path:${a['hierarchy'] ?? ''}:${what}`;
}

/** Whether the device shows its lock screen; a dump that fails says nothing. */
async function showsLockScreenOn(hdc: HdcConnection, remote: string, options: HdcRunOptions): Promise<boolean> {
  try {
    await hdc.shell(['uitest', 'dumpLayout', '-p', remote], options);
    const layout = parseLayout(await hdc.shell(['cat', remote], options));
    return layout === undefined ? false : showsLockScreen(layout);
  } catch {
    return false;
  }
}

/** Whether a node holds nothing: a text field by its value, any other node by the text in it and below it. */
function withEmpty(node: SemanticNode, read: Read): SemanticNode {
  const type = read.projected.details.get(node)?.type ?? '';
  if (isTextField(type)) {
    if (node.states?.secure === true) return node;
    return { ...node, states: { ...node.states, empty: (node.value ?? '') === '' } };
  }
  const texts: string[] = [];
  collectValues(node, texts);
  return { ...node, states: { ...node.states, empty: texts.every((text) => text.trim() === '') } };
}

function collectValues(node: SemanticNode, into: string[]): void {
  for (const child of node.children ?? []) {
    if (child.text !== undefined) into.push(child.text);
    if (child.value !== undefined) into.push(child.value);
    collectValues(child, into);
  }
}

/** `app.open()` takes `restart`, `launchArguments`, and `uri`; anything else is a misspelling. */
function rejectOpenOptions(options: object): void {
  rejectUnknownOptions('app.open', options, ['restart', 'launchArguments', 'uri']);
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}
