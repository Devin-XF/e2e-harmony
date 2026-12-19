/**
 * One HarmonyOS device or emulator behind `hdc`: what it is, its display,
 * and the app lifecycle commands (`bm`, `aa`, `power-shell`) the engine
 * drives an installed app with.
 */

import { basename } from 'node:path';
import { HdcFailure, type HdcConnection, type HdcRunOptions } from './hdc.ts';

/** What the device says of itself, for `info` and diagnostics. */
export interface DeviceInfo {
  /** The model `const.product.model` names, such as `ALT-AL10`. */
  readonly model: string;
  /** The product name, such as `HUAWEI Mate X5`. */
  readonly name: string;
  /** The brand. */
  readonly brand: string;
  /** The system version, such as `OpenHarmony-6.1.0.115`. */
  readonly os: string;
  /** The API level, such as `23`. */
  readonly api: string;
  /** The key `hdc list targets` names the device by. */
  readonly key: string;
}

/** The main display: its size in physical pixels and how many of those a logical pixel (vp) has. */
export interface Display {
  readonly width: number;
  readonly height: number;
  readonly density: number;
}

/** What `bm dump -n` says of an installed bundle. */
export interface BundleInfo {
  readonly name: string;
  readonly versionName: string;
  readonly versionCode: number;
  readonly entryModule: string;
  readonly abilities: readonly { readonly module: string; readonly name: string; readonly entry: boolean }[];
}

/** A parameter of the want an ability starts with. */
export type WantParameter = string | number | boolean;

/** How to start an ability: by bundle, and optionally by ability, module, URI, action, and parameters. */
export interface LaunchRequest {
  readonly bundle: string;
  readonly abilityName?: string | undefined;
  readonly moduleName?: string | undefined;
  readonly uri?: string | undefined;
  readonly action?: string | undefined;
  readonly parameters?: Readonly<Record<string, WantParameter>> | undefined;
}

/** The device did not do what was asked of it. */
class DeviceFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeviceFailure';
  }
}

/** A system parameter, or `undefined` when the device has none of that name. */
async function param(hdc: HdcConnection, name: string, options: HdcRunOptions): Promise<string | undefined> {
  const out = await hdc.shell(['param', 'get', name], options);
  const line = out.split('\n')[0] ?? '';
  return line === '' || /fail/iu.test(line) ? undefined : line.trim();
}

/** Reads the device's facts once per runtime. */
export async function readInfo(hdc: HdcConnection, options: HdcRunOptions = {}): Promise<DeviceInfo> {
  const [model, name, brand, os, api] = await Promise.all([
    param(hdc, 'const.product.model', options),
    param(hdc, 'const.product.name', options),
    param(hdc, 'const.product.brand', options),
    param(hdc, 'const.ohos.fullname', options),
    param(hdc, 'const.ohos.apiversion', options),
  ]);
  return {
    model: model ?? 'unknown',
    name: name ?? model ?? 'unknown',
    brand: brand ?? 'unknown',
    os: os ?? 'unknown',
    api: api ?? 'unknown',
    key: hdc.target ?? 'only device',
  };
}

/**
 * The main display's size and density, from `hidumper`'s dump of the
 * display service. A foldable changes both when it folds, so this is read
 * again whenever a layout dump shows another size.
 */
export async function readDisplay(hdc: HdcConnection, options: HdcRunOptions = {}): Promise<Display | undefined> {
  const out = await hdc.shell(['hidumper', '-s', 'DisplayManagerService', '-a', '-a'], options);
  // The first screen is the built-in one: its property block ends before the next screen's.
  const start = out.indexOf('Screen ID:');
  const section = out.slice(start < 0 ? 0 : start, out.indexOf('Screen ID:', start + 1) < 0 ? undefined : out.indexOf('Screen ID:', start + 1));
  const density = /(?:^|\n)\s*Density(?:InCurResolution)?:\s*([\d.]+)/u.exec(section)?.[1];
  const size = /(?:^|\n)\s*Bounds<L,T,W,H>:\s*0,\s*0,\s*(\d+),\s*(\d+)/u.exec(section);
  if (density === undefined || size === null) return undefined;
  return { width: Number(size[1] ?? 0), height: Number(size[2] ?? 0), density: Number(density) };
}

/** What the device installed under `bundle`, or `undefined` when it has no such bundle. */
export async function readBundle(hdc: HdcConnection, bundle: string, options: HdcRunOptions = {}): Promise<BundleInfo | undefined> {
  let out: string;
  try {
    out = await hdc.shell(['bm', 'dump', '-n', bundle], options);
  } catch (cause) {
    if (cause instanceof HdcFailure && /not found|not exist|10100060|error/iu.test(cause.message)) return undefined;
    throw cause;
  }
  const start = out.indexOf('{');
  if (start < 0) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(out.slice(start));
  } catch {
    return undefined;
  }
  return bundleInfo(parsed, bundle);
}

/** The record of a bundle out of the JSON `bm dump` answers, read field by field; `undefined` for one that is not shaped as a bundle. */
function bundleInfo(value: unknown, bundle: string): BundleInfo | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const abilities: BundleInfo['abilities'][number][] = [];
  if (Array.isArray(record['hapModuleInfos'])) {
    for (const module of record['hapModuleInfos'] as unknown[]) {
      if (typeof module !== 'object' || module === null) continue;
      const { moduleName, abilityInfos } = module as Record<string, unknown>;
      if (!Array.isArray(abilityInfos)) continue;
      for (const ability of abilityInfos as unknown[]) {
        if (typeof ability !== 'object' || ability === null) continue;
        const { name, skills } = ability as Record<string, unknown>;
        if (typeof name !== 'string' || typeof moduleName !== 'string') continue;
        const home = Array.isArray(skills) && (skills as unknown[]).some((skill) => {
          if (typeof skill !== 'object' || skill === null) return false;
          const entities = (skill as Record<string, unknown>)['entities'];
          return Array.isArray(entities) && (entities as unknown[]).includes('entity.system.home');
        });
        abilities.push({ module: moduleName, name, entry: home });
      }
    }
  }
  return {
    name: bundle,
    versionName: string(record['versionName']),
    versionCode: typeof record['versionCode'] === 'number' ? record['versionCode'] : 0,
    entryModule: string(record['entryModuleName']),
    abilities,
  };
}

/** The string a field holds, or `''` for anything else. */
function string(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The process id of the app's process, or `undefined` while none runs. */
export async function readPid(hdc: HdcConnection, bundle: string, options: HdcRunOptions = {}): Promise<number | undefined> {
  const out = await hdc.shell(['pidof', bundle], options);
  const first = out.split(/\s+/u)[0] ?? '';
  return /^\d+$/u.test(first) ? Number(first) : undefined;
}

/**
 * Whether the lock screen is showing, from the place the window manager gives its window: on screen
 * when its order is zero or more. `undefined` when the manager names no such window.
 */
export async function readLocked(hdc: HdcConnection, options: HdcRunOptions = {}): Promise<boolean | undefined> {
  const out = await hdc.shell(['hidumper', '-s', 'WindowManagerService', '-a', '-a'], options);
  const line = out.split('\n').find((entry) => /^\s*SCBScreenLock\d+\s/u.test(entry));
  if (line === undefined) return undefined;
  const order = line.trim().split(/\s+/u)[7];
  return order !== undefined && Number(order) >= 0;
}

/** The screen's state as the power service reports it: `AWAKE`, `LIGHT_SLEEP`, `SLEEP`, or `UNKNOWN`. */
export async function readPowerState(hdc: HdcConnection, options: HdcRunOptions = {}): Promise<string> {
  const out = await hdc.shell(['hidumper', '-s', 'PowerManagerService', '-a', '-s'], options);
  return /Current State:\s*(\S+)/u.exec(out)?.[1] ?? 'UNKNOWN';
}

/** The `aa start` arguments of a launch request. */
function startArguments(request: LaunchRequest, fallback: { ability: string; module: string | undefined }): string[] {
  const args = ['aa', 'start', '-b', request.bundle];
  const ability = request.abilityName ?? fallback.ability;
  args.push('-a', ability);
  const module = request.moduleName ?? fallback.module;
  if (module !== undefined) args.push('-m', module);
  if (request.action !== undefined) args.push('-A', request.action);
  if (request.uri !== undefined) args.push('-U', request.uri);
  for (const [key, value] of Object.entries(request.parameters ?? {})) {
    if (typeof value === 'string') args.push('--ps', key, value);
    else if (typeof value === 'number') args.push('--pi', key, String(Math.trunc(value)));
    else args.push('--pb', key, value ? 'true' : 'false');
  }
  return args;
}

/** One device: the commands the engine runs on it, each in the caller's budget. */
export class Device {
  constructor(
    readonly hdc: HdcConnection,
    readonly info: DeviceInfo,
  ) {}

  /** Starts an ability and waits until the system says it started. */
  async launch(request: LaunchRequest, fallback: { ability: string; module: string | undefined }, options: HdcRunOptions = {}): Promise<void> {
    const out = await this.hdc.shell(startArguments(request, fallback), options);
    if (/start ability successfully/iu.test(out)) return;
    const detail = out.split('\n').find((line) => /error|fail/iu.test(line)) ?? out.split('\n')[0] ?? '';
    throw new DeviceFailure(`the device did not start ${request.bundle}${request.uri === undefined ? '' : ` at ${request.uri}`}: ${detail.trim()}`);
  }

  /** Stops every process of `bundle`. */
  async stop(bundle: string, options: HdcRunOptions = {}): Promise<void> {
    await this.hdc.shell(['aa', 'force-stop', bundle], options);
  }

  /** Erases the app's data and cache, as a fresh install has none. */
  async clearData(bundle: string, options: HdcRunOptions = {}): Promise<void> {
    await this.hdc.shell(['bm', 'clean', '-n', bundle, '-d'], options);
    await this.hdc.shell(['bm', 'clean', '-n', bundle, '-c'], options);
  }

  /** Installs a `.hap` or `.app` from the host, replacing the copy the device has. */
  async install(localPath: string, bundle: string, options: HdcRunOptions = {}): Promise<void> {
    const remote = `/data/local/tmp/e2e-install-${Date.now()}-${basename(localPath)}`;
    try {
      await this.hdc.run(['file', 'send', localPath, remote], { ...options, timeoutMs: options.timeoutMs ?? 300_000 });
      const out = await this.hdc.shell(['bm', 'install', '-p', remote], { ...options, timeoutMs: options.timeoutMs ?? 300_000 });
      if (!/install bundle successfully|already installed/iu.test(out)) throw new DeviceFailure(`the device did not install ${bundle}: ${out.split('\n')[0] ?? ''}`.trim());
    } finally {
      await this.hdc.shell(['rm', '-f', remote], { timeoutMs: 10_000 }).catch(() => undefined);
    }
  }

  /** Removes the app from the device. */
  async uninstall(bundle: string, options: HdcRunOptions = {}): Promise<void> {
    const out = await this.hdc.shell(['bm', 'uninstall', '-n', bundle], options);
    if (!/uninstall bundle successfully/iu.test(out)) throw new DeviceFailure(`the device did not uninstall ${bundle}: ${out.split('\n')[0] ?? ''}`.trim());
  }

  /** Keeps the screen on for `timeoutMs`, so a long step does not find the device asleep; the device's own timeout returns with the session. */
  async keepAwake(timeoutMs: number, options: HdcRunOptions = {}): Promise<void> {
    await this.hdc.shell(['power-shell', 'timeout', '-o', String(Math.max(10_000, Math.ceil(timeoutMs)))], options);
  }

  /** Restores the screen-off timeout the user set. */
  async restoreTimeout(options: HdcRunOptions = {}): Promise<void> {
    await this.hdc.shell(['power-shell', 'timeout', '-r'], options);
  }

  /** Whether the device has `bundle` installed. */
  installed(bundle: string, options: HdcRunOptions = {}): Promise<boolean> {
    return readBundle(this.hdc, bundle, options).then((info) => info !== undefined);
  }
}
