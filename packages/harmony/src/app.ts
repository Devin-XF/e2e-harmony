/**
 * The app a HarmonyOS target declares: checked at config load by
 * `validate`, and read back from `EngineApp.declared` when a worker starts.
 */

import path from 'node:path';
import { ConfigurationError, rejectUnknownKeys, type EngineAppDeclaration, type EngineValidateOptions, type EngineValidateResult } from '@e2e-dev/core/engine';
import type { WantParameter } from './device.ts';

/** What the engine reads of a target's `app`. */
export interface HarmonyApp {
  /** The installed app's bundle name, such as `com.example.app`. */
  readonly bundleId?: string;
  /** A built `.hap` or `.app` package, relative to the project root, installed before the first launch. */
  readonly appPath?: string;
  /** The device it runs on, as `hdc list targets` names it; the only connected device when omitted. */
  readonly deviceId?: string;
  /** The ability to start; the entry ability when omitted. */
  readonly abilityName?: string;
  /** The module the ability lives in; the entry module when omitted. */
  readonly moduleName?: string;
  /** The link base `screen.navigate()` resolves a path against, such as `myapp://open`. */
  readonly linkBase?: string;
  /** Parameters of the want the ability starts with, by key: a string, a number, or a boolean. */
  readonly launchArguments?: Readonly<Record<string, WantParameter>>;
}

/**
 * Every key a HarmonyOS target's `app` may carry: the fields core checks
 * itself and the ones this engine reads. The rest are listed so each is
 * refused with its reason rather than as a misspelling.
 */
const APP_KEYS: readonly string[] = ['url', 'basicAuth', 'linkBase', 'identity', 'environment', 'bundleId', 'appPath', 'deviceId', 'abilityName', 'moduleName', 'launchArguments', 'permissions'];

/** The parameter value of a want: a string, a finite number, or a boolean. */
function isParameter(value: unknown): value is WantParameter {
  return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
}

/**
 * A HarmonyOS target drives an installed app: `bundleId` names it, and
 * `appPath` optionally names a package installed first. The identity that
 * binds saved sessions is the bundle name, else the package path.
 */
export function validateHarmonyApp(app: EngineAppDeclaration, { fileApp }: EngineValidateOptions): EngineValidateResult {
  if (fileApp === true) {
    throw new ConfigurationError('INVALID_CONFIG', 'app.url names a file, but a harmony() target drives an installed app; name it with app.bundleId');
  }
  if (app.url !== undefined) {
    throw new ConfigurationError('INVALID_CONFIG', 'app.url is declared, but a harmony() target drives an installed app; name it with app.bundleId or app.appPath');
  }
  rejectUnknownKeys('app', app, APP_KEYS);
  if (app['permissions'] !== undefined) {
    throw new ConfigurationError('INVALID_CONFIG', 'app.permissions is declared, which a harmony() target cannot set: HarmonyOS asks the user for a permission while the app runs, so grant it in the test by tapping the dialog');
  }
  const { bundleId, appPath, deviceId, abilityName, moduleName, linkBase, launchArguments } = harmonyApp(app);
  if (bundleId === undefined && appPath === undefined) {
    throw new ConfigurationError(
      'INVALID_CONFIG',
      "a harmony() target needs app.bundleId or app.appPath: it drives an installed app, such as app: { bundleId: 'com.example.app' } or app: { appPath: 'entry/build/default/outputs/default/entry-default-signed.hap', bundleId: 'com.example.app' }",
    );
  }
  if (appPath !== undefined && !/\.(hap|app)$/iu.test(appPath)) {
    throw new ConfigurationError('INVALID_CONFIG', `app.appPath must name a .hap or .app package, got ${JSON.stringify(appPath)}`);
  }
  if (linkBase !== undefined && !/^[a-zA-Z][\w+.-]*:\/\/\S+$/u.test(linkBase)) {
    throw new ConfigurationError('INVALID_CONFIG', `app.linkBase must be an absolute link with a scheme, such as 'myapp://open', got ${JSON.stringify(linkBase)}`);
  }
  void deviceId;
  void abilityName;
  void moduleName;
  void launchArguments;
  if (bundleId !== undefined) return { appIdentity: bundleId };
  return appPath === undefined ? {} : { appIdentity: path.posix.normalize(appPath.replaceAll('\\', '/')) };
}

/** The HarmonyOS fields of a declaration, each checked for its shape; `INVALID_CONFIG` for one of the wrong type. */
export function harmonyApp(declared: EngineAppDeclaration): HarmonyApp {
  return {
    ...named('app.bundleId', declared['bundleId']),
    ...named('app.appPath', declared['appPath']),
    ...named('app.deviceId', declared['deviceId']),
    ...named('app.abilityName', declared['abilityName']),
    ...named('app.moduleName', declared['moduleName']),
    ...named('app.linkBase', declared['linkBase']),
    ...parameters(declared['launchArguments']),
  };
}

function named(label: string, value: unknown): { readonly [key: string]: string } {
  if (value === undefined) return {};
  if (typeof value !== 'string' || value.trim() === '') throw new ConfigurationError('INVALID_CONFIG', `${label} must be a non-empty string`);
  return { [label.slice(4)]: value };
}

function parameters(value: unknown): { readonly launchArguments?: Readonly<Record<string, WantParameter>> } {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigurationError('INVALID_CONFIG', 'app.launchArguments must be an object of the want parameters the ability starts with, such as { page: "detail", id: 42 }');
  }
  const out: Record<string, WantParameter> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === undefined) continue;
    if (!isParameter(entry)) throw new ConfigurationError('INVALID_CONFIG', `app.launchArguments.${key} must be a string, a number, or a boolean`);
    out[key] = entry;
  }
  return { launchArguments: out };
}

/** The absolute link a test or the agent navigates to: a path against `linkBase`, or an absolute link on the same scheme. */
export function resolveLink(input: string, linkBase: string | undefined): string {
  if (/^[a-zA-Z][\w+.-]*:\/\//u.test(input)) {
    if (linkBase !== undefined && new URL(input).protocol === new URL(linkBase).protocol) return input;
    throw new ConfigurationError('POLICY_DENIED', `${JSON.stringify(input)} is not a link into the app: a harmony() target opens ${linkBase === undefined ? 'no scheme, as the target declares no app.linkBase' : `links of ${new URL(linkBase).protocol}// only`}`);
  }
  if (linkBase === undefined) throw new ConfigurationError('APP_URL_REQUIRED', `"${input}" is a path, but the target declares no app.linkBase to resolve it against, such as { linkBase: "myapp://open" }`);
  if (input === '' || input.startsWith('/')) {
    const base = new URL(linkBase);
    return `${base.protocol}//${base.host}${input === '' ? base.pathname : input}`;
  }
  if (input.startsWith('#') || input.startsWith('?')) return linkBase + input;
  throw new ConfigurationError('POLICY_DENIED', `"${input}" is neither an absolute link nor a path starting with "/"`);
}
